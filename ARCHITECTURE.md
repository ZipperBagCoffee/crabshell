# Crabshell Architecture (v21.247.0)

## Overview

Crabshell is a multi-runtime Claude Code / Codex / Antigravity CLI (`agy`) plugin. All hosts use native hook manifests backed by shared turn-state, memory, workflow, compaction, and subagent cores. Behavioral rules live in one source (`scripts/core/rules-text.js`), kept in `CLAUDE.md` or an existing `AGENTS.md` on Claude and in `AGENTS.md` (or an already marked `GEMINI.md`) on Codex and agy, with `RULES` given at `SessionStart` outside the 9,500-char memory budget only when that host's instruction file is missing or stale. Claude Code retains automatic SessionEnd capture and deterministic guards; behavioral pressure/sycophancy/scope hooks and check-watching hooks are removed. Codex uses synchronous native lifecycle events and explicit memory/document skills; agy saves sessions to `logbook.md` at Stop. All runtimes share `.crabshell/` storage without launching or requiring each other. Version 21.193.0 replaces the verification runner, manifest and check-watching hooks with direct-use verification (`skills/verifying/SKILL.md`); one-process Claude event dispatchers (v21.125.0), write-only Bash, Write/Edit, and Codex `apply_patch` path guarding (v21.203.0, v21.205.0), 12-char hashed per-session memory/loaded-skill state (v21.124.0, v21.203.0, v21.205.0), and the SessionStart memory budget remain.

## Core Philosophy

### Asking & Human Oversight (Internal Task Contract)
Before changing code, identify the user's scope and inspect named references. When the work must match a reference, the comparison goes on while it is made: compare before accepting a candidate, extending it or combining parts, correct the mismatch that matters most, compare again, and stop when the requested properties match and the protected ones still hold (v21.247.0). Never ask what the conversation, files or data already answer: look them up first (v21.211.0). On a question, answer without starting unrequested work; on a clear instruction, handle obvious steps directly; ask only when two readings lead to different results, or before destructive/irreversible actions, writes outside the workspace (the new folder of a new start excepted, v21.246.0), external installs, undiscoverable product decisions, or deleting files other than your own temporary files. (The standalone `UNDERSTANDING-FIRST` section was consolidated here in v21.203.0.)

### Direct-Use Verification
Verification is using what you built the way its user would (`skills/verifying/SKILL.md`):
- Exercise the requested path in the finished product. Check each independently observable result, including what a reader can conclude from the rendered document. Collect measurements during that run.
- When the request is to fix a problem, make the problem happen yourself before reading the code.
- Write down the goal of the request first, as one yes/no question (can its user now do what they wanted the result for?), then the expected result, for this request only: the ticket's numbered criteria and the Intent Anchor items and Plan decisions it touches, or what the request says must be there; the project goal only tells what it is for and what is left out. For a program it is what it must do; for a document or slide, what its reader must get and which facts and numbers must be right. Expected results that need judgment become yes/no questions with a passing answer and evidence before the review, and the re-check uses the same list. A defect is the goal missed, even when every criterion passes, the expected result missing, something that stops or spoils it (for documents and slides: a number or fact that differs from its source, a chart comparing the wrong things, a sentence whose fact or conclusion changes with how it is read, a missing item, overflow or overlap), a break in something the change touches, a failing judgment answer or a failed ticket check; everything else is a note for the report, never offered as work (v21.232.0), and so is an error that did not come up during the check and almost never will, when preventing it would make the system heavy. The report starts with whether the goal is reached (v21.239.0).
- The parent looks first, except at a result judged by eye (a model, picture, animation, effect or screen) that the user sent back before or whose way of making was changed: there someone who neither made it nor directed the making compares it with the original and the user's own messages, may name differences that are not on the list and may answer that every candidate falls short. A shortfall still in the result, also one the maker wrote down, is a missed goal. On a host that cannot start another worker the parent looks itself and says so (v21.246.0).
- Review the requested changes once and list every issue before fixing anything. The advisor decides how to address the list. The parent keeps related fixes together and can assign independent groups in parallel when that saves time overall. A separate reviewer checks the combined result once across the original scope. The parent reads the evidence and reports.
- No second round: an item that still fails is reported with its cause; newly found defects are reported and recorded as work waiting for the user's decision, not fixed; notes stay in the report. A small fix, or a host that cannot start workers, is fixed and re-checked once by the parent, which says so (v21.221.0).
- Report what you tried and what you saw (screenshots, output, and what only a person can judge).

### Single-Source Rules & Turn-State Injection (v21.203.0, v21.205.0)
- **One home for behavioral rules (`scripts/core/rules-text.js`)**: the managed block stands in `CLAUDE.md`, or in an existing `AGENTS.md` when `CLAUDE.md` is absent, on Claude, and in `AGENTS.md`/`GEMINI.md` on Codex and agy. Session start updates only a file that already holds Crabshell rules (`syncHostRules()`). When none of the host's files holds them, `addMissingRules()` writes the block when a tool call, a shell command included, first changes a project file outside `.crabshell/` and `.git/`; a shell command does not count, and a session with only questions leaves no such file (v21.240.0). Until then every session gets `RULES` at its start: on Claude in pieces from `session-rules.js`, on Codex and agy via `options.extraContext` outside the 9,500-char `SessionStart` memory budget (`hooks/codex-hooks.json` sets `additionalContextLimit: 5000` so Codex's default 2,500-token spill cap does not truncate it). `claude-md-rules.js` replaces a rules section only when its end is certain (its end marker before the next `#` or `##` heading, or a text Crabshell shipped); any other older copy stays under a current block that says it applies (v21.238.1). The block opens with `## Crabshell Rules (Core Principles Alignment)` (`MARKER_START`); the heading up to v21.241.0, `## CRITICAL RULES (Core Principles Alignment)` (`LEGACY_MARKER_START`), opens one too, so an existing file moves to the new heading in place (v21.242.0). On agy each of the two files that holds rules is kept current.
- **Per-prompt `additionalContext` (turn state only)**: runtime anchors (`Node.js Path`, `Project Root Anchor`, `Timezone` via `core/first-turn-context.js`, ~253–401 chars on a normal turn) plus changing turn state (selected task, goal updates, pending memory notices, prompt-aware memory snippets deduplicated once per session in `session-state/<key>/injected-snippets.json`). No per-turn copy of `COMPRESSED_CHECKLIST`, `NON_USER_CHECKLIST`, or `CODEX_DELEGATION` (moved to `skills/codex-delegation/SKILL.md`).
- **Error fallback**: logs the error to `stderr` and still emits any already computed pending memory notice when the normal path throws an exception.

## System Architecture

```
+--------------------------------------------------------------------------+
|                           Claude Code CLI                                 |
+--------------------------------------------------------------------------+
|  Hooks (hooks.json) — one process per event (v21.125.0)                  |
|  +---------------+  +-------------------+  +------------------------------+|
|  | SessionStart  |  | UserPromptSubmit  |  | PreToolUse                   ||
|  | load-memory   |  | inject-rules      |  | (not Read|Grep|Glob)         ||
|  | (compact:     |  |                   |  | adapters/claude/pre-tool-use ||
|  |  post-compact |  +-------------------+  | path·web·docs·log·           ||
|  |  effects)     |                         | work-gate                    ||
|  +---------------+  +-------------------+  +------------------------------+|
|  | Stop          |  | PostToolUse(.*)   |                                  |
|  | completion-   |  |                   |  +------------+  +--------------+|
|  | controller    |  | adapters/claude/  |  | SessionEnd |  | PostToolBatch||
|  | (Best answer  |  | post-tool-use     |  | counter    |  | special-case ||
|  |   at Stop     |  | counter·rules·    |  |  final     |  |  + worktree  ||
|  |  in-process)  |  | watchdog·notices· |  +-----+------+  +--------+-----+|
|  |               |  | skills-loaded     |        |                  |      |
|  +-------+-------+  +--------+----------+        |                  |      |
+----------+-+------------------------+----------------+--------------+-----+
             |                        |                |              |
             v                        v                v              v
+--------------------------------------------------------------------------+
|  scripts/                                                                 |
|                                                                           |
|  +--------------------+  +--------------------------------------------+  |
|  | load-memory.js     |  | inject-rules.js                           |  |
|  | - Load logbook.md  |  | - First prompt: prepare memory files      |  |
|  | - Load L3 summaries|  | - Inject runtime anchors + turn state      |  |
|  | - Load project.md  |  |   (no per-turn rules copy, v21.203.0)      |  |
|  |   (+ confirmed Goal|  | - Project description: SessionStart only  |  |
|  |    first, v21.224) |  | - Goal Updated: once on change (v21.224)  |  |
|  | - Load moc-digest  |  | - Inject prompt-aware memory snippets     |  |
|  | - Selected task    |  | - Note whether the user typed it          |  |
|  | - Auto-sync hosts  |  |                                           |  |
|  |   (detached, opt-in|  |                                           |  |
|  |    v21.225)        |  |                                           |  |
|  +--------------------+  |                                           |  |
|                          | - Detect pending delta → INSTRUCTION      |  |
|                          | - Detect pending rotation → INSTRUCTION   |  |
|                          | - Current Task and matching log entries   |  |
|                          +--------------------------------------------+  |
|  +--------------------+  +--------------------------------------------+  |
|  | counter.js         |  | core/work-gate.js (PreToolUse)             |  |
|  | - check: counter++ |  | - Match project writes to ticket or hotfix |  |
|  |   + L1 + rotation  |  | - Check planned files and loaded skills    |  |
|  | - final: last L1   |  | - Pass .bak copies and git-ignored files   |  |
|  | - search-memory    |  +--------------------------------------------+  |
|  | - compress         |                                                  |
|  +--------------------+  +--------------------------------------------+  |
|                          | doc-watchdog.js (PostToolUse)              |  |
|  +--------------------+  | - Record project edits and document writes |  |
|  | extract-delta.js   |  | - Keep docsWritten for the work gate        |  |
|  | - extractDelta()   |  |                                            |  |
|  | - readSessionL1()  |  +--------------------------------------------+  |
|  +--------------------+  +-------------------+  +--------------------+   |
|                          | search.js         |  | memory-rotation.js |   |
|  +--------------------+  | - L1/L2/L3 search |  | - checkAndRotate() |   |
|  | constants.js       |  +-------------------+  +--------------------+   |
|  | - thresholds       |                                                  |
|  | - file paths       |  +-------------------+  +--------------------+   |
|  +--------------------+  | find-node.sh      |  | search-docs.js     |   |
|                          | - fallback locator|  | - BM25 full-text   |   |
|  +--------------------+  | - WSL path guard  |  | - field boosting   |   |
|  | utils.js           |  +-------------------+  +--------------------+   |
|  | - shared helpers   |                                                  |
|  +--------------------+  +-------------------+  +--------------------+   |
|                          | lint-obsidian.js   |  | migrate-obsidian.js|   |
|  +--------------------+  | - 5-check linter  |  | - frontmatter+wiki |   |
|  | shared-context.js  |  | - report output   |  | - --generate-moc   |   |
|  | - rule texts       |  +-------------------+  | - --generate-digest|   |
|  +--------------------+                          +--------------------+   |
+--------------------------------------------------------------------------+
          |                    |                    |
          v                    v                    v
+--------------------------------------------------------------------------+
|  .crabshell/memory/ (Project Storage)                                     |
|  +-------------------------------------------+  +-------------------+    |
|  | Auto-created:                              |  | sessions/         |    |
|  | - logbook.md (rolling, auto-rotates)        |  | l1.jsonl, archive/|    |
|  | - logbook_*.md (L2 archives)                |  +-------------------+    |
|  | - *.summary.json (L3 summaries)            |  +-------------------+    |
|  | - memory-index.json (rotation/delta state) |
|  | - counter.json (PostToolUse counter)       |  | logs/             |    |
|  | - session-state/<key>/ (per session)       |  | - refine.log      |    |
|  |                                            |  | - inject-debug.log|    |
|  | Optional (create with /setup-project):     |  +-------------------+    |
|  | - ../project.md (SessionStart + Subagent)  |                           |
|  +-------------------------------------------+                           |
+--------------------------------------------------------------------------+
          |
          v
+--------------------------------------------------------------------------+
|  Skills Layer (host-native skill bundles)                                |
|  +---------------------------------+  +--------------------------------+ |
|  | Operational Skills (17)         |  | Memory Skills (6)              | |
|  | - discussing    (D documents)   |  | - save-memory                  | |
|  | - ticketing     (T documents)   |  | - load-memory                  | |
|  | - planning      (existing P)    |  | - search-memory                | |
|  | - investigating (I documents)   |  | - clean-memory (user-only)     | |
|  | - hotfix        (H, small fix)  |  | - memory-delta                 | |
|  | - progress      (board)         |  | - memory-rotate                | |
|  | - verifying     (direct-use)    |  |                                | |
|  | - finding-dead-code             |  | Setup & Cleanup Skills (3)     | |
|  | - finding-special-cases         |  |                                | |
|  | - structuring   (reader-first)  |  | - setup-project                | |
|  | - codex-delegation              |  | - clean-claude (user-only)     | |
|  | - knowledge     (K pages)       |  | - clear-claude-memory (user)   | |
|  | - status        (healthcheck)   |  |                                | |
|  | - lint          (doc linter)    |  |                                | |
|  | - search-docs   (BM25 search)   |  |                                | |
|  | - sync-hosts                    |  |                                | |
|  | - starting-over (new start)     |  |                                | |
|  +---------------------------------+  +--------------------------------+ |
+--------------------------------------------------------------------------+
```

## Antigravity CLI (agy) Runtime (v21.195.0)

`agy plugin install` reads `.antigravity-plugin/plugin.json`, the root `hooks.json` and `skills/`. `scripts/adapters/agy/hook-contract.js` maps agy's camelCase payloads (`conversationId`, `workspacePaths`, `transcriptPath`, `lastUserInput`, `toolCall`) to the shared hook shape, and the adapters call the same cores as Codex: memory context at SessionStart (checking `AGENTS.md`/`GEMINI.md`, updating the managed block in a file that already holds it, and appending `RULES` via `extraContext` outside the 9,500-char memory budget when missing or stale), `inject-rules.js` at the first PreInvocation of a prompt (runtime anchors and turn state only), path policy, content-only docs guard and the work gate (v21.212.0) at PreToolUse (inspecting every hunk of `edit_file` `Edits`, `{"decision":"deny"}`; `{}` otherwise, which leaves the call to agy's own permission checks from agy 1.5.30 on, v21.242.1), skill reads for the work gate, document-write recording, the rules file and counter tracking at PostToolUse, and memory capture at Stop (clearing this session's `delta_temp.txt` blocks, checking rotation, and never falling back to another session's L1, v21.205.0). agy has no summarizer agents, so Stop writes a plain summary of the session's new L1 entries to `logbook.md`. `core/agy-transcript.js` lets `refine-raw.js`, `core/transcript.js`, `core/session-intent.js` and `core/user-words.js` read agy transcripts; the user's messages come from there, because `lastUserInput` reaches the hook only for the message that starts a turn, and a `CHECKPOINT` step (agy shortened the conversation) brings one line naming the messages file before the next model call (v21.245.0). Claude's summarizer agents live in `claude-agents/`, declared in `.claude-plugin/plugin.json`, because agy reads `agents/` and rejects `model: haiku`. `agy plugin import claude` converts Claude's `hooks/hooks.json` instead of using the root `hooks.json`, so `/crabshell:install-agy` (`scripts/install-agy.js`) removes such a copy, runs `agy plugin install <plugin root>` and checks that the installed `hooks.json` is this copy's.

## Codex Native Runtime

```
.agents/plugins/marketplace.json
        |
        v
Codex marketplace -> installed cache -> .codex-plugin/plugin.json
                                      |-- skills: codex-skills/
                                      `-- hooks: hooks/codex-hooks.json
                                                     |
                +------------------------------------+-----------------------------------+
                | SessionStart/UserPromptSubmit/compact/subagent/Stop/PostToolUse        |
                | PreToolUse path policy, docs guard, work gate (v21.212.0)                 |
                v                                                                        v
       adapters/codex/* -> shared memory/workflow/compaction cores               core/path-policy.js
                |                                                                        |
                +----------------------- native Codex hook output ------------------------+
```

- The explicit manifest hook path is a runtime boundary: Codex does not default-discover Claude's `hooks/hooks.json`.
- Codex exposes synchronous events: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostCompact`, `SubagentStart`, `Stop`, and `Interrupt`. The last one is still registered but does nothing (v21.240.0).
- Every Codex hook command resolves its adapter inside a Promise fail-open boundary; synchronous module-load errors and rejected adapter `main()` calls are absorbed with exit 0.
- SessionStart reads shared memory and selected task, judges `AGENTS.md`, updates the managed rules block where the file already holds it, and appends `RULES` outside the 9,500-char memory budget only when missing or stale (`hooks/codex-hooks.json` sets `additionalContextLimit: 5000`, v21.205.0). `getProjectMemoryPath()` may copy a legacy-only description into `.crabshell/project.md` without deleting or overwriting existing files. Claude's automatic SessionEnd transcript/delta save remains Claude-only.
- Installed launchers target the active project. The document tool takes an absolute `--project-dir` and creates D/T/I/H/K documents. For new planned work, `ticketing` passes the confirmed discussion ID as `--parent`. The `planning` skill appends to an existing P log.
- Stop decides nothing about open work on any host. Codex Stop stores the file changes this session observed as progress evidence (`flushObserved`), kept for the next Stop when the turn was interrupted. Interactive Claude runs the Best answer check through `completion-controller.js`.
- The pressure counters were removed in v21.172.0 (nothing read them); behavioral pressure/scope hooks, fixed-count, role-collapse, and behavior-verifier surfaces remain retired from both runtimes. Claude's sycophancy guard was restored in v21.166.0 (Stop send-back and file-write block for agreement with nothing checked in the turn) and removed again in v21.180.0 (D179, false alarms); `best-answer.js` points to the `"Before every answer"` rule in `CLAUDE.md` (which includes checked-against-tool-results) instead.
- `codex-doctor.js` probes both CLIs and derives installed, activated, trusted, behavior-verified, degraded, drifted, and unsupported states. Codex desktop app remains a separate unexercised row.
- `scripts/install-codex.js` remains a legacy/development bridge and is not part of the native default path. It also sets the top-level `sandbox_mode` in `~/.codex/config.toml` to `workspace-write` when missing (`core/codex-sandbox.js`, v21.221.1), so `codex exec` without `--sandbox` can write.

### Concurrent sessions (v21.124.0)

Several host sessions may work in one project. State is split by what it describes:

- Per session: the save counter, L1 read position, loaded-skills record, turn record (rule block added, whether the user typed the prompt), injected-snippets record (v21.205.0), received prompts and `user-messages.md` (v21.243.0), the last hand-on of work (`handed-on`, v21.246.0), doc-watchdog edit record (v21.154.0), path-advisory record (v21.202.0), and memory-notice record (notices given answer-first; v21.156.0) (`memory/session-state/<key>/`, where `key` is a 12-char SHA-256 hex prefix of `session_id` since v21.205.0 so Codex UUIDv7 IDs never collide, with legacy 8-char folder read fallback; since v21.205.1 the first save after the update moves a running session's 8-char L1 files and `sessionDelta` entry to the new key), the delta watermark (`memory-index.json` `sessionDelta[key]`; since v21.191.0 also `committedL1`, the L1 prefix the last save covered, so extraction rereads only what follows). Payloads without a session id use the legacy project-wide fields or the `_` entry.

Locks carry an owner token and are taken over only from a dead or stale owner, one process at a time. SessionStart memory is assembled within `SESSION_START_MAX_CHARS` (9,500) by priority, held work and recent memory together, the recent logbook leaving room for the knowledge list and the open discussions while work is held (v21.239.2), below Claude Code's 10,000-character inline limit.

### Stop hook and locks

`completion-controller.js` runs at Stop on Claude and Codex and never blocks because of open work or an interruption; any other event returns at once. On Claude it asks the Best answer question once per prompt. No record of authorization or interruption is kept: `core/completion-control.js`, `core/recovery-context.js` and `completion-control.json` were removed in v21.240.0, and an old `completion-control.json` is neither read nor deleted. `state-lock.js` serializes shared state writes; since v21.183.2 a writer waits while the lock keeps changing hands (up to 3 s per holder, 7 s per process) and retries Windows EPERM lock-file deletions.

## Memory Hierarchy (v13.0.0+)

```
+--------------------------------------------------------------------------+
|  L1: Raw Session Transcripts                                              |
|  - sessions/*.l1.jsonl (refined logs; unused for 30 days → archive/)      |
+--------------------------------------------------------------------------+
|  L2: Rolling Memory (auto-rotates at 23,750 tokens)                       |
|  - logbook.md (active, grows with each session)                           |
|  - logbook_YYYYMMDD_HHMMSS.md (archived when rotated)                      |
+--------------------------------------------------------------------------+
|  L3: Compressed Summaries (Haiku-generated JSON)                          |
|  - logbook_YYYYMMDD_HHMMSS.summary.json                                    |
|    (themes, keyDecisions, issues, overallSummary)                         |
+--------------------------------------------------------------------------+
```

## Hook Flow

```
1. SessionStart
   └─> load-memory.js (Claude) / adapters/{codex,agy}/session-start.js
       ├─> Load project context, the selected task and recent memory through core/memory-context.js (one budget shared by priority; a part left out is named, v21.239.2)
       ├─> On resume, include both reminders only with a retained memory section or task
       ├─> Claude: project instruction file’s managed block rewritten when it differs (existing marked block only; core/claude-md-rules.js, v21.155.0)
       ├─> Codex/agy: judge AGENTS.md/GEMINI.md, update a managed block that is already there, and append RULES via extraContext outside the 9,500-char memory budget only when missing or stale (v21.205.0)
       └─> Return native SessionStart context
   └─> session-rules.js --part=1, --part=2 (Claude only; matcher startup|clear|compact, v21.239.2)
       └─> While the project files Claude reads hold no Crabshell rules: RULES in pieces under the 10,000-character limit each command has; no file is written

2. UserPromptSubmit (every prompt)
   └─> inject-rules.js
       ├─> Every prompt: make a missing .crabshell folder (init.js ensureStorage; SessionStart on all hosts does it first, v21.239.1)
       ├─> First prompt of a session, whatever it says: make the memory files and drop a stale delta queue (core/execution-lifecycle.js)
       ├─> Inject runtime anchors (Node.js Path, Project Root Anchor, Timezone) via additionalContext
       │   (No per-turn COMPRESSED_CHECKLIST or CODEX_DELEGATION copy since v21.203.0 — rules live in the project instruction file, Codex delegation in skills/codex-delegation/SKILL.md)
       ├─> Resolve the requested work through core/progress-context.js, suppressing repeated evidence
       │   Finished titles and aliases can be candidates. An explicit ID or continuation can select finished work.
       ├─> A prompt the user typed: rank the logbook by its words with the document search (search-docs.js rankByWords: BM25 over whole words of two or more characters, also without their Korean particle; the later entry first on a tie), up to 3 entries and 2,000 characters; entries this session holds are left out (core/logbook-seen.js). A task report or another session's message brings none (v21.240.0)
       ├─> A message queued in the same turn: progress and snippet sections only when their text changed (core/turn-state.js, v21.191.0)
       ├─> Check for pending rotation (summaryGenerated: false)
       │   └─> If yes: Inject the rotation notice → Claude executes memory-rotate skill
       ├─> Check for emergency stop keywords (core/doc-types.js) → replace entire context with the diagnostic reset: stop, read the rules file, check the recent turns and tool outputs, then report a broken rule or that none was broken (v21.242.0)
       └─> Output indicator: [rules injected], [rules + rotation pending]
           (Claude pending notices are directives, once per turn on its first prompt: answer first when the user asked something, otherwise run memory-delta / memory-rotate before other work; after a skipped save, before other work (v21.240.0); summarizers in the background; a denied tool leaves the input pending and is reported. Codex emits a pending notice without invoking missing skills.)

3. PreToolUse (every tool except Read|Grep|Glob) — one process: adapters/claude/pre-tool-use.js (v21.125.0)
   Each guard loads and runs inside its own try/catch (a failing guard is skipped, the rest decide).
   All guards run even after one denies;
   stdout printed by any module while the guards run goes to stderr, so the host reads one JSON object.
   Deny = exit 0 + hookSpecificOutput.permissionDecision "deny" with every reason; notices = additionalContext.
   ├─> path-guard (shell calls & file writes) — core/path-policy.js + core/shell-writes.js
   │   ├─> Shell: deny only a write into another project's .crabshell; what counts as a write is what core/shell-writes.js
   │   │   reads (see Scripts Reference), a path behind a cd to a full path or a variable set in the same command included; not code handed to an interpreter (v21.240.0)
   │   ├─> Write/Edit: deny file writes targeting another project's .crabshell (v21.203.0)
   │   ├─> Bash reads of another project's .crabshell: notice once per session and target project (v21.202.0); mentions, temp folders, unknown variables: nothing
   │   ├─> Block Edit on memory/logbook.md — append-only enforcement directing to scripts/append-memory.js (v20.3.0, v21.203.0)
   │   └─> Block Write shrink on logbook.md — line count decrease detection directing to scripts/append-memory.js (v20.6.0, v21.203.0)
   ├─> web-guard (WebFetch|WebSearch) — WebFetch raw-fetch redirect; WebSearch enforces ordered searchOrder (exa → tavily → gemini via agy --print → gpt via codex --search exec → WebSearch, v21.203.0), grouping matching MCP servers (exa + plugin:exa:exa = one step) and skipping unavailable steps
   ├─> docs-guard (file writes; a shell command that writes a document is refused, v21.236.0) — content-only checks (skill-first write gate removed v21.203.0): a new discussion ticket needs the Plan and its Implementation Details (v21.135.0), combining missing Reader Structure and design/Skills lines into one block reason (v21.202.0); an I### investigation document (not a file kept beside it) must hold a ## Constraints heading after the write (v21.240.0); a discussion moved to concluded/abandoned needs a complete ## Closing Check (core/discussion-close.js) and new D tickets numbered criteria (v21.214.0); nor while a git worktree its tickets record is still on disk and active, kept without a dated user decision, or marked removed (v21.215.0); one discussion open at a time — a new or reopened one is denied while another is open — no new ticket once the round is over or the discussion is closed, and rows left undone need Why not done and Next time (v21.234.0)
   ├─> log-guard (file writes) — v21.4.0+, narrowed v21.131.0; combined pending sections + planned skill-use block reason (v21.202.0); numbered tickets need an action, observation and current pass per criterion before verified (v21.237.0)
   │   ├─> Deny a ticket → done while Execution Results is still template text or a planned skill lacks a Result line
   │   └─> Deny a ticket → verified while any result section is still template text or a planned skill lacks a Result/matching Check or a numbered criterion lacks a current pass with evidence
   ├─> work-gate (shell calls and file writes) — core/work-gate.js
   │   ├─> Check this session's open ticket or hotfix, planned files and skills opened during the session. Subagents keep file scope without reopening skills.
   │   ├─> A file entry excludes its parent folders and covers its .bak copy. A folder such as src/lib/ covers all descendants.
   │   └─> A file no document names passes only when git ignores it (v21.240.0)
   └─> handoff-brief (shell calls, only when no guard denies) — core/handoff-brief.js (v21.243.0)
       ├─> A brief file that orca orchestration worker-start, task-create or a work-giving send, or codex exec, is about to send: the user's messages since the last hand-on and those the brief names, with the question the worker settles first, and the criteria and plan skill lines of a ticket it names (struck-through ones left out) go under its heading, every other message into an appendix at its end; none is left out for its length; a brief sent through Orca has to fit into one request, 1 MB (v21.246.0). Sent again, this session's blocks are replaced, another session's stay
       ├─> A BRIEF.md that starts work over (scripts/start-over.js), named by any command that starts a worker: the same, without the question and without a path of the old ticket or records (v21.246.0)
       ├─> First hand-on after new messages: the coordinator is told to start over with the starting-over skill if they reject the way the result was made (v21.246.0)
       └─> Work handed on without a file, or with a file git tracks or a .crabshell document: the coordinator gets the path of the whole messages and of the ticket, once per new user message
   (pressure-guard unwired from PreToolUse in v21.113.0 — I083 R4/R5; deleted v21.130.0; sycophancy-guard restored for file writes v21.166.0, removed v21.180.0; check-watching guards and commit reminder removed v21.193.0)
   Read|Grep|Glob have no PreToolUse hook since v21.125.0; the other-project notice comes from PostToolUse.

3.5. Stop — v21.107.0 single owner (SubagentStop unwired v21.193.0)
   └─> completion-controller.js
       ├─> Claude: nothing blocks because of open work or an interruption; events other than Stop return at once (v21.240.0). Codex: flushObserved stores the file changes seen as progress
       ├─> best-answer stopStep — by default, check every user-started answer once in interactive Claude, with or without tools
       └─> after the output: core/guard-fires records the question as a best-answer notice (v21.179.0)

   Guard fire record (v21.179.0): core/dispatch.js runChecks keeps collected.fired ({guard: check.name, channel, text}) and writes nothing;
   the host adapters (adapters/claude/dispatch.js emit, adapters/codex/pre-tool-use.js) and completion-controller main call
   core/guard-fires recordFires after their stdout write, with only the channels actually sent. One JSON line per item in
   .crabshell/memory/logs/guard-fires.jsonl; errors swallowed; scripts/guard-record.js reads it with the transcript backfill.

4. PostToolUse (all tools) — one process: adapters/claude/post-tool-use.js (v21.125.0)
   ├─> counter check (skips subagent `agent_id` payloads since v21.201.0 and `saveCountSkipTools`, default `["Poll"]`, since v21.205.0; default interval 30)
   │   ├─> Increment this session's counter (session-state/<key>/counter.json, no shared lock)
   │   └─> At this session's threshold, under the memory-index lock: checkAndRotate() — archive if > 23,750 tokens →
   │       create/update this session's L1 from its own read position (session-state/<key>/l1-cursor.json) →
   │       extractDelta(key) — this session's L1 only, after its own watermark → appends a "session=<key>" block to delta_temp.txt
   ├─> rules-file (file writes) — while none of the files Claude reads holds Crabshell rules, write them into CLAUDE.md, or an existing AGENTS.md (core/rules-text.addMissingRules, v21.240.0)
   ├─> doc-watchdog record (file writes) — in-project code edits (any file outside .git/ and .crabshell/) and D/P/T/I/H document writes in this session's session-state record (v21.154.0); other files write nothing (v21.191.0); skips subagent `agent_id` payloads (v21.201.0)
   ├─> rule-source-notice (file writes) — v21.189.0: lines added to a rule file or a document's [Project] line
   │   not in the project's sources → additionalContext once per file and prompt; never blocks (Claude auto-memory branch removed v21.203.0; subagents skipped v21.226.0)
   ├─> special-case-record (file writes) — queue one-case edit candidates in session state (core/special-case-notice, v21.213.0)
   ├─> worktree-record (shell calls, Agent/Task, ticket INDEX writes) — queue a new linked git worktree, or the cleanup question when the last ticket of a discussion ends (core/worktree-notice, v21.215.0)
   ├─> skills-loaded-record (Skill, a Read of a SKILL.md; the main agent's Read keeps only the file to name after a compaction, v21.244.0) — record loaded skills in session state via core/skill-flag.noteSkillLoaded, a subagent's in skills-loaded-agent-<id> (skill-tracker.js deleted v21.203.0; renamed v21.213.0; subagents and SKILL.md reads v21.213.2)
   ├─> (skill-check-record unwired v21.226.0, D229)
   ├─> path notice (non-write, non-shell calls) — reading another project's .crabshell: additionalContext once per session and target project (v21.202.0) says it is not this project's
   └─> home-path-notice (shell calls) — after a successful git commit, name added lines holding the home folder path (v21.186.0)

4.6. PostToolBatch (Claude) — one process: adapters/claude/post-tool-batch.js (v21.184.0; skill-check unwired v21.226.0)
   ├─> special-case-notice — the queued one-case edits → one additionalContext line per prompt (v21.213.0); Codex shows it at
   │   PreToolUse (not on a denied call), agy at PreInvocation (agy turn counted at invocationNum 0)
   └─> worktree-notice — the queued worktree notices (record it on the ticket; ask the user about cleanup) → additionalContext
       (v21.215.0); Codex and agy show them where they show the special-case notice

5. SessionEnd
   └─> counter.js final
       ├─> Any session with a user message is saved (v21.239.2); the check stops reading at the first one
       ├─> One memory-index lock hold (waits up to 800 ms): updateSessionL1 — the interval save's incremental path, refining only what was written since the last save and moving this session's read position (so --resume adds no duplicates)
       ├─> archiveSessionLogs — move session logs not written for 30 days to sessions/archive/, unchanged (core/session-archive.js, v21.240.0)
       ├─> extractDelta(sid8) for remaining content; lock busy → the L1 tail is still saved
       └─> Remove this session's counter; prune session-state folders older than 30 days

6-7. Compaction — Claude has no PreCompact/PostCompact hooks since v21.125.0
   Their output reaches no model. After compaction Claude fires SessionStart with source "compact":
   └─> load-memory.js → compactLoadedSkills (reset memory notice skills, keep session history for the work gate) + reopenSkillsText (the skills opened before, with their folders, v21.244.0) + core/post-compact-effects.js (append compaction.log)
   Codex takes no text from PreCompact/PostCompact either (v21.244.0): adapters/codex/post-compact.js only appends the log, and
   └─> adapters/codex/session-start.js (source "compact") → core/compaction-context.js: warning, opened skills, goal, held task, documents, memory

8. SubagentStart — v21.21.0
   └─> subagent-context.js
       └─> Root anchor, worker contract and checklist (including No sabotage and User's words), project concept, goal and parent task, then the user's own messages of the parent session (core/user-messages.js, v21.243.0): whole or named with their file, never cut; Orca's own notices left out, and a line that a result whose way was rejected is not patched (v21.246.0)
```

## Skills Architecture

### Document Skills
Crabshell stores current work and earlier records in the project's gitignored `.crabshell/` folder.

| Skill | Document Type | Code | Purpose |
|-------|--------------|------|---------|
| discussing | Discussion | D001 | Record decisions and confirm the implementation plan |
| ticketing | Ticket | D001_T001 | Carry out one part of the discussion's plan |
| planning | Existing plan | P001 | Append a log entry to an existing plan |
| investigating | Investigation | I001, I002... | Independent research/analysis |
| (retired: light-workflow, v21.112.0) | Worklog | W001, W002... | Legacy worklog history — read-only; no longer treated as active workflow blocking Stop (v21.203.0) |

The discussion holds the current plan in `## Plan` and parents its tickets (`D###_T###`). Existing plans keep their `P###_T###` tickets. Investigations and worklogs are independent.

Each document type has an `INDEX.md` for tracking. While tickets are still being worked, a changed plan is confirmed in the same discussion and its added tickets are created there. Close the discussion explicitly after its Closing Check. One discussion is open at a time; after one round it is closed with why and next time on each row left, and a new discussion created with `--from` carries those rows over (v21.234.0). Only legacy plan workflows can close a linked discussion when the plan's tickets are verified.

### Workflow Skills

| Skill | Purpose |
|-------|---------|
| hotfix | A small change (a few lines in one or two files, no hook, guard or gate code): an H document with Problem, Fix, Skills and Check (and an optional Kind line naming the broken assumption, v21.213.0) written right before the edit, its skills opened, the fix, then the check and status done (H creation came back in v21.212.0 after a pause since v21.130.0). Replaced light-workflow in v21.112.0 (D113). |
| lint | Obsidian document linter — 5 checks (orphans, broken wikilinks, stale status, missing frontmatter, INDEX inconsistencies). |
| search-docs | BM25 full-text search across D/P/T/I/H/W/K documents with field boosting (title 3x, tags 2x, id 1.5x). |
| verifying | Direct-use verification and the Verify flow: one review lists every issue, the advisor decides the fixes, workers apply them in one round, a separate reviewer checks the combined result, and the parent reports (rewritten v21.193.0; one-pass flow v21.221.0; expected-behavior criteria v21.231.0; expected results, documents and notes v21.232.0; who looks first v21.246.0). |
| starting-over | Start work over whose way of making the user rejected: a new worker in a new folder with accepted parts and originals only (`scripts/start-over.js`), the first part looked at before the rest, then the accepted files back into the project; a small flaw is fixed in place (v21.246.0) |
| finding-special-cases | List edits that fix only one case (`scripts/special-cases.js --diff/--all`) and judge each: the broken assumption, every place it holds, fix or keep (v21.213.0) |
| finding-dead-code | Find code nothing reaches from the project's declared entry points (check code and docs included), any language, with evidence per item (v21.194.0) |
| structuring | Reader-first structure for anything a person will see or read (v21.144.0) |
| codex-delegation | Guidelines for delegating tasks from Claude Code to Codex via `/codex:rescue` (relocated from per-turn injection in v21.203.0) |
| clean-claude | User-only (`disable-model-invocation: true`): inspect, back up, and clean global `CLAUDE.md`/`rules/*.md`, then merge `autoMemoryEnabled: false` and `permissions.deny` into `settings.json` (v21.203.0) |
| clear-claude-memory | User-only (`disable-model-invocation: true`): list and move Claude Code built-in `projects/*/memory/` folders into `<config>/crabshell-backup/<timestamp>/memory/` without deleting (v21.203.0) |

### Memory Skills

| Skill | Purpose |
|-------|---------|
| save-memory | Manual memory save trigger |
| load-memory | Rebuild full context after compaction/restart |
| search-memory | L1/L2/L3 search (--deep for L1 transcripts, archived ones included) |
| clean-memory | User-only (`disable-model-invocation: true`): list unused files, `.bak` copies, and finished `delta-jobs/` in `.crabshell/memory/`, move them to `.crabshell/backup/<timestamp>/memory/` after confirmation (never deletes), and move session logs unused for 30 days to `sessions/archive/` |
| memory-delta | Mandatory on a pending notice (once per turn; after the answer when the user asked something, otherwise first): prepare fixed input, one background summarizer per part, one finalize command |
| memory-rotate | Auto-trigger L3 summary generation after rotation |
| progress | Progress board from documents and logbooks (needs a decision → current work → works now → what changed), one work item's detail, history, evidence or resume text, and user-requested `correct`/`alias`/`unlink`; Codex runs the bundled `codex-skills/progress/scripts/progress.js` |

### Agent Structure
The parent agent owns the end-to-end decision path:

```
internal task contract
        |
        v
inspect -> implement -> Verify flow (review list -> advisor -> fixes -> review combined result) -> report
        |                         ^
        +-- optional workers -----+
            (bounded evidence; no completion authority)
```

The internal contract has five fields (v21.206.0): `original_request`, `required_outcomes`, `non_goals`, `observable_success`, and `blocking_unknowns`. The parent may delegate bounded work when it helps, but it retains named-reference resolution, diff inspection, the Verify flow (its own review, then reading the reviewer's outputs), side-effect checks, and completion authority. Explore/review workers are read-only and workers do not fan out.

The parent decides which independent outcomes justify a handoff as part of normal work. The Verify flow keeps one round of fixes and one separate review of the combined result, with the small-change and host exceptions above.

## Scripts Reference

| Script | Hook | Purpose |
|--------|------|---------|
| `find-node.sh` | (fallback utility) | Cross-platform Node.js locator retained for fallback use; direct hooks run `node` from `hooks.json` in v21.99.3 |
| `load-memory.js` | SessionStart | Load memory and update an existing managed rules block. On compaction, move skills to `beforeCompact` for the work gate and reset the list used by memory notices. |
| `session-rules.js` | SessionStart (`startup`, `clear`, `compact`), once per piece | Send `RULES` in pieces while the project files Claude reads hold no Crabshell rules (`core/rules-text.js` `claudeSessionRules`); read-only (v21.239.2) |
| `inject-rules.js` | UserPromptSubmit | Prepare the memory files at the first prompt of a session, inject runtime anchors, turn state, selected task evidence and related snippets (no per-turn rules checklist copy; Codex delegation moved to `skills/codex-delegation/SKILL.md` in v21.203.0), emergency stop, delta/rotation detection |
| `counter.js` | PostToolUse, SessionEnd | Main engine: counter, L1 creation, rotation, moving old session logs to `sessions/archive/`; starts `memory-worker.js` when memory work is pending (Claude, v21.220.0) |
| `memory-worker.js` | Started detached by `counter.js` (PostToolUse save, SessionEnd) and `load-memory.js` (SessionStart) | Saves pending memory without the model (v21.220.0): lock (`memory-worker.lock`, pid and heartbeat), `prepareDelta`, one `claude -p --safe-mode --tools "" --model haiku --no-session-persistence` call per part with the delta-summarizer prompt, `finalizeDelta`; then pending archive summaries with memory-summarizer; failures recorded in `memory-worker.json`, which `core/memory-notice.js` reads to tell the model only when the worker failed or stalled |
| `docs-guard.js` | PreToolUse (file writes and shell calls) | Content-only document guard (skill-first write gate removed v21.203.0): block a new `D###_T###` ticket whose discussion lacks a Plan, Reader Structure, design/Skills lines, or ticket Implementation Details (`core/plan-entry.js`, unified last-match parser v21.226.0); require a `## Constraints` heading in an `I###` investigation document after the write (v21.240.0); deny closing a discussion without a complete `## Closing Check` (`core/discussion-close.js`, Claude/Codex/agy) and a new D ticket without numbered criteria (v21.214.0), or while a recorded git worktree is still on disk without removal or a dated keep decision (`worktreeProblems`, v21.215.0); deny a new or reopened discussion while another is open (`checkOneOpen`) and a new ticket under a closed or round-done discussion (`newTicketProblem`); a row left undone needs Why not done and Next time, a carried-over item its own row (v21.234.0); refuse a shell command that creates or changes a workflow document or its INDEX.md (`checkShellWrite`: each written path from `core/path-policy.js` `shellCallTargets` judged in the folder the command was in at that point; limits in CHANGELOG 21.240.0; removals pass; a glob is compared with the documents on disk; a document folder as target counts), and check a Codex `Add File` ticket like a whole write (v21.236.0) |
| `rule-source-notice.js` | PostToolUse (Write\|Edit), POST_CHECKS `rule-source-notice` (v21.189.0) | After a write adds lines to a rule file (CLAUDE.md, CLAUDE.local.md, AGENTS.md, GEMINI.md, SKILL.md, .claude/rules\|agents\|commands, .crabshell/project.md) or a document's [Project] line not copied word for word from the project's sources (whitespace and `*`/backticks aside, a trailing note naming the source file allowed — v21.190.0): one notice per file and prompt (session state `rule-source-notice`); reads another project's description without writing (`readableProjectMemoryPath`). Claude auto-memory branch removed v21.203.0; subagents skipped v21.226.0 |
| `core/work-gate.js` | PreToolUse `work-gate` on Claude, Codex and agy (v21.212.0) | Deny a project-file write without this session's open ticket or hotfix, or before this session has opened the required skills; Codex/agy PostToolUse and Claude `prompt-expansion.js` feed the documents and skills it reads; deny a file the active ticket's Implementation Details or hotfix's Fix does not name (v21.214.0; v21.226.0 tightens `namesExactly` so single-file mentions do not open unplanned immediate siblings, and exempts subagents with `agent_id` from skill-reopen loops while keeping planned file scope) (v21.229.1 excludes parent folders from file entries and keeps skill history after compaction) Tickets of a closed discussion are not active (v21.234.0). A planned file's `.bak` copy and git-ignored files pass; there is no exception for temporary folders (v21.240.0). |
| `log-guard.js` | PreToolUse (ticket INDEX writes) | Reads status changes with `core/index-rows.js`. Checks Execution Results for done and all result sections for verified. For numbered tickets each criterion needs a current pass with an action and observation. A handoff lets the discussion close with unfinished work. It does not certify the ticket. A departed Intent Fidelity row needs `approved by user: <what>, <YYYY-MM-DD>` in its last cell (v21.238.0). Claude, Codex and agy share the check. |
| `verify-guard.js` | deleted (v21.171.0; unwired v21.153.0) | Formerly blocked Final Verification writes until the declared checks ran; unwired because it re-ran the check the work had just run |
| `path-guard.js` | PreToolUse via `adapters/claude/pre-tool-use.js` (Bash\|Write\|Edit); Read\|Grep\|Glob notice via `post-tool-use.js` | Block shell and file-tool writes into another project's .crabshell (v21.125.0, v21.203.0: reads get a notice once per session and target project; prose, patterns, heredoc text, temp folders and unknown variables are not blocked); block Edit on logbook.md and Write shrink on logbook.md (v20.6.0), directing to `scripts/append-memory.js` (v21.203.0). Runs alone too |
| `web-guard.js` | PreToolUse (WebFetch\|WebSearch) | Block WebFetch (small-model summarization, lossy by design) with URL-substituted raw-fetch redirect (trafilatura → r.jina.ai → curl); enforce ordered `searchOrder` on WebSearch (default `exa → tavily → gemini` via `agy --print` → `gpt` via `codex --search exec` → built-in `WebSearch`, configurable in `.crabshell/memory/config.json`, v21.203.0; when `searchOrder` is unset and `searchTools` is set, MCP steps follow `searchTools` exclusion and ordering, v21.205.0), grouping matching MCP servers (`exa` + `plugin:exa:exa` = one step), detecting command steps in current-turn shell/REPL calls, skipping unavailable steps, and listing untried steps in order; modes block/warn/off via `webGuard` config |
| `clean-claude.js` | `/crabshell:clean-claude` (user-only, v21.203.0, v21.205.0) | `--list` inspects global `CLAUDE.md`/`rules/*.md`/`settings.json`; `--apply <path>` validates `settings.json` strictly, backs up originals and `settings.json` into timestamped `crabshell-backup/<time>/` on every run (creating `settings.json.bak` once without overwriting it), writes cleaned files, and merges `autoMemoryEnabled: false` + deduplicated `permissions.deny` (`Edit(//...)` under `CLAUDE_CONFIG_DIR`) |
| `clear-claude-memory.js` | `/crabshell:clear-claude-memory` (user-only, v21.203.0) | Lists `<config>/projects/*/memory/` folders and file counts; with confirmation (`확인`/`--confirm`/`--apply`), moves only those folders into `<config>/crabshell-backup/<timestamp>/memory/<projectFolder>/` via `core/claude-backup.js` without deleting |
| `clean-memory.js` | `/crabshell:clean-memory` (user-only, v21.204.0, v21.205.0) | Lists unused files, `.bak` copies, and finished `delta-jobs/` in `.crabshell/memory/` without modifying files (keeping live `.lock`/`.tmp`/`.steal`); with confirmation (`확인`/`--confirm`), acquires `.memory-index.lock`, moves them into `.crabshell/backup/<YYYYMMDD_HHMMSS>/memory/` via `core/claude-backup.js` continuing past per-item errors, and runs `counter.js compress`, which moves session logs unused for 30 days to `sessions/archive/` |
| `core/memory-usage.js` | shared library (v21.204.0, v21.205.0) | Scans runtime `.js` files under `scripts/` (excluding `_test-*`, `fixtures/`, `testlib/`) to collect referenced `.crabshell/memory/` entry names, prefixes, and runtime suffixes (`.lock`/`.tmp`/`.steal`) without any hardcoded leftover list |
| `core/claude-backup.js` | shared library (v21.203.0) | Timestamped backup directory builder and copy/move helpers shared by `clean-claude.js`, `clear-claude-memory.js`, and `clean-memory.js` |
| `core/handoff-brief.js` | PreToolUse `handoff-brief` on Claude, Codex and agy (v21.243.0) | Puts the user's messages and the named ticket's criteria and skills into the brief file a command sends to another agent: what is new since the last hand-on above the coordinator's text, the rest in an appendix (v21.246.0); tells the coordinator where they are when there is no file it may change. Holds the name and mark of a brief that starts work over (`START_OVER_FILE`, `START_OVER`). Denies nothing |
| `start-over.js` | `starting-over` skill (Claude, Codex wrapper, agy) | `--to --keep --rejected-files --goal --start --rejected --first`: checks everything, then makes the new folder outside the project (named files only, own git repository and `.crabshell`, `BRIEF.md`), changes the old folder's path in text files and prints what to look at and how to start a worker. `--return --files`: brings accepted files back, all or none, with a `.bak`, unless one changed since the start. Keeps the hashes of each start in `.crabshell/start-over/` (v21.246.0) |
| `core/user-messages.js` | `core/subagent-context.js`, `core/handoff-brief.js`, `inject-rules.js` (`notePrompt`) | The user's own messages of a session, word for word (v21.243.0): from the Claude transcript by sender, otherwise the prompts received, said to be of unknown sender; fits whole messages into a given room for a subagent and names the rest with `user-messages.md`; splits them into new and older ones for a brief; leaves out the notices Orca types into the session, with the numbers of the others unchanged (v21.246.0) |
| `core/path-policy.js` | shared library | Host-neutral memory path decisions for all hosts; `shellCallTargets` and `shellCallFiles` say which paths a shell call writes, for `docs-guard.js`, `core/work-gate.js`, `core/held-work.js` and the Codex recorder (v21.240.0) |
| `core/shell-writes.js` | shared library | Reads one Bash or PowerShell command the way its shell does (quotes, heredocs, pipelines, redirects, substitutions) and returns the paths it writes (`shellWriteTargets`), each placed in the folder the command is in at that point, with a mark for a removal and for a folder that is only made. Read as writes: redirects; `rm rmdir mkdir touch tee mv cp ln robocopy`, `sed -i`, `curl -o`; the cmdlets that write, copy, move, rename or remove files, `Expand-Archive` and `Invoke-WebRequest -OutFile`, with their aliases; `[IO.File]` writes, copies, moves and deletes; code handed to `bash -c`, `powershell -Command` or `$(…)`, up to three levels deep. Home and project folder variables, and variables set to a literal in the same command, are resolved. What it does not see is listed under Limits in CHANGELOG 21.240.0 (one parser since v21.240.0) |
| `adapters/claude/pre-tool-use.js`, `adapters/claude/post-tool-use.js`, `adapters/claude/post-tool-batch.js`, `adapters/claude/prompt-expansion.js`, `adapters/claude/dispatch.js`, `core/dispatch.js` | Claude PreToolUse / PostToolUse; PostToolBatch and UserPromptExpansion since v21.184.0 (Codex PreToolUse shares `core/dispatch.js`) | One process per event: each check loads its module inside its own try/catch, stdout redirected to stderr while they run, one JSON object out (v21.125.0). Since v21.153.0 checks route by the call's shape (`core/tool-shape.js`: a shell call or a file write, whatever the tool is named); the check runner is `core/dispatch.js` for both hosts and each adapter builds its own output; PreToolUse matches every tool but Read, Grep and Glob |
| `core/post-compact-effects.js` | shared library | Post-compaction effects: compaction log; Claude runs it at SessionStart(compact), Codex from its PostCompact hook |
| `core/first-turn-context.js`, `core/memory-context.js`, `core/workflow-context.js` | shared libraries | Runtime anchors (`Node.js Path`, `Project Root Anchor`, `Timezone`), memory with preserving legacy-description copy, and Current Task text with host event-specific guidance |
| `core/compaction-context.js`, `core/subagent-context.js` | shared libraries | Compaction context and bounded task-specific child context for both hosts |
| `progress.js` | `progress` skill (Claude, Codex wrapper, agy) | Board, show, history, evidence and resume read with `getProgress(..., {persist: false})` and write nothing; `correct`, `alias` and `unlink` call `appendChange` once, read the item again and exit 1 if a correction does not show |
| `core/progress-sources.js` → `core/progress-store.js` → `core/progress.js` → `core/progress-view.js` | shared libraries | One path from records to output: `listSources`/`readSource` read documents, INDEX lists and logbooks into evidence; `snapshot` caches them in `.crabshell/progress/index.json` (re-reads only files whose size or time changed; `fast` reads none and reports `complete: false`) and reads `changes.jsonl` (marks superseded, conflicting, missing-original and changed-original corrections); `getProgress` builds work items; the view renders the board and the resume text. None touches `memory/`, session deltas, delta jobs or documents |
| `core/progress-context.js` | `inject-rules.js`, `core/memory-context.js`, `core/compaction-context.js` and `core/subagent-context.js` use read-only lookup. `refreshAfterSave` runs from `core/delta-transaction.js`, `codex-memory.js`, `adapters/codex/post-tool-use.js`, `adapters/agy/stop.js` and, after a document write, from `adapters/claude/post-tool-use.js` and `adapters/agy/post-tool-use.js` through `core/held-work.js` (v21.233.0). `completion-controller.js` calls `flushObserved` | `heldTask` supplies the session's held work (one lookup with the held ID as `activeId`) during prompt, session start, compaction and worker start; hook lookups pass `wholeNames`. The user's words never clear or move the held work. Ready starts omit unrelated history, while `/clear` and incomplete reads keep the previous memory path. Codex captures each file's task at write time (the held work only in a turn about it) and records the evidence at Stop |
| `core/held-work.js` | `doc-watchdog.js` (`recordEdit`, `recordDocWrite`: the one place a main-agent document write is recorded on all hosts), `inject-rules.js`, `core/progress-context.js`, `core/compaction-context.js`, `core/memory-context.js`, `core/subagent-context.js`, `progress.js` | The work a session holds (v21.233.0): `noteDocWrite` holds the discussion family of a written discussion or ticket (a failed call or a document that no longer exists holds nothing; the last one of a call wins), `readHeld` lets go when the work ends, `familyBrief` reads the discussion file itself (project goal, Intent, what it adds, Convergence Criteria, [User] constraints, the held item's current decision, unfinished tickets, Out of Scope; whole lines cut with a count and the source; v21.241.0), `heldInTurn` says whether the turn is about it (continuation, an item of the same work named, or one of its documents written this turn), `workKey` compares items by the work they belong to |
| `core/session-archive.js` | `counter.js final` and `compress`, `clean-memory.js` | Moves the files of `sessions/` last written more than 30 days ago (`SESSION_STATE_MAX_AGE_MS`) to `sessions/archive/`, unchanged; a name the archive already has stays where it is. Nothing is deleted, and the deep search reads both folders (v21.240.0) |
| `core/support-state.js` | shared library | Derive the seven live doctor states without a version compatibility table |
| `adapters/codex/*` | Codex native lifecycle | Normalize native lifecycle payloads and emit Codex-native results without Claude exit-code semantics |
| `completion-controller.js` | Stop on Claude and Codex | Never blocks because of open work. Claude: asks the Best answer question in-process. Codex: stores the observed file changes as progress evidence |
| `codex-doctor.js` | shared status skill | Query live Claude/Codex CLI, plugin/cache, skills, hook trust/hash, direct behavior, degradation, and drift; keep Codex app separate |
| `codex-memory.js` | Codex skills | Explicit load/save/search/status against the active project's shared `.crabshell/` store |
| `run-orchestration-corpus.js` | regression CLI | Run baseline/current Codex conversation fixtures, reference perturbation, false-done rejection, and workspace side-effect checks |
| `_test-cross-platform-native-hosts.js` | release smoke | Isolated Windows/Linux Claude Code CLI and Codex CLI install/activation matrix; app reported separately |
| `best-answer.js` | Stop (in completion-controller) | Interactive Claude checks a nonempty answer once per user prompt. Default `"always"` includes zero-tool chat. `"tools-only"` skips confirmed zero-tool turns and asks if tool use is uncertain. `"off"` or legacy `ask: false` disables it. A newer state file triggers the `stop_hook_active` fallback. |
| `sycophancy-guard.js` | — | Removed v21.180.0 (D179): its keyword blocks were mostly false alarms; `best-answer.js` points to the `"Before every answer"` rule in `CLAUDE.md` instead. |
| `guard-record.js` | Developer CLI | Before changing a hook, guard or rule, compare the proposal with `why` and `userDecisions` in `.crabshell/guard-record.json`. `--check` warns on wired guards and notices with missing or invalid decisions (exit 0 alone). A missing wired entry gives exit 1. |
| `skill-check.js` | unwired (v21.226.0; standalone module retained for tests) | Formerly reminded main agent after first batch with no skill opened (v21.184.0); unwired in D229 (4/46 conversion) while `skills-loaded` tracking remains active for `work-gate` |
| `skill-tracker.js` | deleted (v21.203.0) | Formerly set the document-skill write flag for `docs-guard`; removed with the skill-first write gate (`adapters/claude/post-tool-use.js` calls `core/skill-flag.noteSkillLoaded` directly for loaded-skill tracking) |
| `extract-delta.js` | (library) | L1 delta extraction, timestamp watermarks, temp file management |
| `memory-rotation.js` | (library) | Token-based rotation: archive at 23,750 tokens, 2,375 token carryover |
| `search.js` | (library) | Multi-layer L1/L2/L3 search; the deep search reads `sessions/` and `sessions/archive/`, newest first, five matches per log file and the number of further ones |
| `constants.js` | (library) | Centralized thresholds, file paths |
| `utils.js` | (library) | Shared utilities: readJsonOrDefault, readIndexSafe, writeJson, getProjectDir |
| `init.js` | (library) | Project initialization, index preservation on parse error |
| `transcript-utils.js` | (library) | Shared stdin/transcript utilities: readStdin, findTranscriptPath, encodeProjectPath, normalizePath |
| `refine-raw.js` | (library) | raw.jsonl -> l1.jsonl conversion (async + sync with optional byte offset) |

## Configuration Constants (constants.js and core/memory-budgets.js)

| Constant | Value | Description |
|----------|-------|-------------|
| ROTATION_THRESHOLD_TOKENS | 23750 | Effective rotation threshold (25000 * 0.95) |
| CARRYOVER_TOKENS | 2375 | Carryover on rotation (2500 * 0.95) |
| MEMORY_DIR | memory | Memory storage directory |
| SESSIONS_DIR | sessions | Session storage directory |
| SESSION_STATE_MAX_AGE_MS | 30 days | Session state unused this long is removed, session logs move to `sessions/archive/` |
| INDEX_FILE | memory-index.json | Rotation tracking + delta state |
| COUNTER_FILE | counter.json | Legacy project-wide PostToolUse counter (payloads without a session id); sessions count in session-state/<key>/counter.json |
| SESSION_STATE_DIR | session-state | Per-session state: counter, L1 cursor, loaded skills, turn record, held work (`progress-selection`, `held: true`), last named item (`progress-looked`, `progress-named`), the turn's items (`progress-turn`), evidence fingerprint, pending Codex file changes, injected snippets, doc-watchdog edits, path-advisory (key = 12-char SHA-256 hex prefix of session_id, `SESSION_KEY_LENGTH: 12`, with legacy 8-char read fallback, v21.205.0) |
| MEMORY_FILE | logbook.md | Active memory file |
| SESSION_START_MAX_CHARS | 9500 | SessionStart memory. Resume reserves both reminders and emits them only with retained memory. |
| PROMPT_MAX_CHARS | 32768 | Context from inject-rules.js. Reserve anchors and notices first, then task text, goal changes and snippets. |
| PROMPT_MEMORY_MAX_CHARS | 3500 | Combined prompt task and snippet limit, equal to RECOVERY_CONTEXT_CHARS |
| SNIPPET_CAP_CHARS | 2000 | Per block for task or candidate text and for snippets, including headings and line breaks |
| SNIPPET_MAX_SECTIONS | 3 | Maximum logbook sections per prompt |
| DELTA_JOBS_DIR | delta-jobs | Fixed memory inputs and per-attempt summaries |
| DELTA_SUMMARY_FILE | delta_summary_temp.txt | Legacy standalone summary input |

`core/progress-store.js` keeps its own `index.json` and `changes.jsonl` in `.crabshell/progress/`. The first caches source evidence. The second holds corrections and observed changes. `core/memory-budgets.js` supplies the default board page budget (`SESSION_START_MAX_CHARS`) and task preview budget (`SNIPPET_CAP_CHARS`).

A title or alias alone leaves `done`, `verified`, `concluded`, `abandoned` and `closed` documents out of Current Task. The strongest matches remain candidates. A weaker match does not take over. Explicit IDs and continuations of a session selection take precedence. The progress CLI uses `includeTerminal: true` for direct lookups. Hook lookups pass `wholeNames` (v21.233.0): paths are taken out of the prompt before IDs are read (a path-only prompt is not a continuation), and a name selects only when the prompt holds the whole title or one alias as whole words (spacing and punctuation inside it free, a Korean particle after it allowed, not inside a path or before a file extension); the longest name wins, a tie or a finished winner selects nothing, and a partial match never selects.

Prompt evidence and snippet delivery are tracked separately. A heading without its entry does not count as delivered. The entries a start or a compaction carried and the summaries of the session's own conversation are on the same per-session record as its snippets, so an entry another session adds can still come up (v21.239.3). If a changed goal exceeds the remaining space, a one-time preview keeps it from crowding out future snippets. On resume the two reminders tell the agent to check past records against current files and the latest request, and to search beyond the loaded logbook excerpt before concluding a record is absent.

## Memory Rotation Flow

Delta input uses a separate prepare/finalize path: `append-memory.js --prepare-delta`
moves the queue into `delta-jobs/<jobId>/input.txt`, while new extraction appends to a
new queue. The available summarizer writes the returned attempt-specific summary.
`--finalize-delta --job-id=... --summary-file=...` appends, advances the captured L1
cutoff, clears flags and cleans only its own input/summary files under index/rotation
locks. A committed job marker prevents duplicate completed appends on retry. Legacy
append remains supported when no prepared job is active. This does not promise
atomic recovery from arbitrary partial disk writes or loss of the underlying disk.

```
logbook.md grows with session summaries
        |
        v
checkAndRotate() called on each check
        |
        v
estimateTokens(content) > 23,750?
    +---+---+
    | YES   | NO
    v       v
Rotate    (continue)
    |
    v
1. Archive to logbook_YYYYMMDD_HHMMSS.md
2. Keep last 2,375 tokens as carryover
3. Update index.json
4. Output [CRABSHELL_ROTATE] trigger
    |
    v
Haiku agent generates L3 summary
    |
    v
Save to *.summary.json
```

## memory-index.json Structure

```json
{
  "version": 1,
  "current": "logbook.md",
  "rotatedFiles": [
    {
      "file": "logbook_20260113_120000.md",
      "rotatedAt": "2026-01-13T12:00:00.000Z",
      "tokenCount": 24500,
      "summary": "logbook_20260113_120000.summary.json",
      "summaryGenerated": true
    }
  ],
  "stats": {
    "totalRotations": 0,
    "lastRotation": null
  },
  "lastMemoryUpdateTs": "2026-02-01T12:00:00.000Z",
  "deltaCreatedAtMemoryMtime": 1234567890123.456
}
```

| Field | Description |
|-------|-------------|
| lastMemoryUpdateTs | ISO timestamp of last processed L1 entry (for delta extraction) |
| deltaCreatedAtMemoryMtime | logbook.md mtime when delta was created (for cleanup validation) |
| deltaReady | Flag: true when delta_temp.txt is ready for processing |
| deltaJob | Active fixed input ID/hash/cutoff and preparing/ready/appending/appended/complete state |
| pendingLastProcessedTs | Maximum retained L1 cutoff over sessions (compatibility); finalization advances only its captured cutoff and preserves newer queued input |
| sessionDelta | Per-session watermarks `{ [sid8]: { seenAt, pendingTs, committedTs } }` (v21.124.0); a delta job snapshots `processedThroughBySession` and finalization commits each session's cutoff |
| lastL1TranscriptMtime | Legacy project-wide transcript mtime, used only for payloads without a session id (sessions keep theirs in session-state/<sid8>/l1-cursor.json) |
| lastL1TranscriptOffset | Legacy project-wide byte offset, used only for payloads without a session id and once for sessions predating v21.124.0 |

### counter.json Structure (v20.5.0)

```json
{
  "counter": 0
}
```

Separated from memory-index.json to eliminate Write race condition during delta processing. Since v21.124.0 this file is the legacy counter for payloads without a session id; each session counts in `session-state/<sid8>/counter.json` without the shared lock, and memory-index.json is written only at a save (rotation/L1/delta).

## L3 Summary Structure

```json
{
  "sourceFile": "logbook_20260113_120000.md",
  "generatedAt": "2026-01-13T12:05:00.000Z",
  "themes": [
    { "name": "Authentication", "summary": "Implemented JWT-based auth..." }
  ],
  "keyDecisions": [
    { "decision": "Use bcrypt for passwords", "reason": "Industry standard" }
  ],
  "issues": [
    { "issue": "Login timeout bug", "status": "resolved" }
  ],
  "overallSummary": "This period focused on authentication system..."
}
```

## Known Limitations

### Stop Hook Text Block Gap
- The Stop hook's `stop_response` field contains only the **last text block** of multi-block responses. When Claude produces text, then calls a tool, then produces more text, only the final text block is visible to the Stop hook.
- **Impact on sycophancy detection** (historical; sycophancy-guard was removed in v21.180.0): Sycophancy patterns in early text blocks (before tool calls) are invisible to the Stop hook. A response that agrees without evidence in block 1, calls Write in block 2, and writes a summary in block 3 would only have block 3 checked by the Stop hook.
- **Partial mitigation (historical, before v21.113.0)**: The PreToolUse layer of `sycophancy-guard.js` parsed mid-turn transcript text before each Write|Edit call. This catches sycophancy that precedes file writes, but only for Write|Edit — not for Read, Grep, Glob, or Bash tool calls.

### Guard Consolidation (IA-6 Analysis, revised v21.125.0)
Until v21.124.0 each guard was its own hook process; one Edit started 10 synchronous processes. v21.125.0 runs each Claude event's guards in one process. The four reasons for keeping them separate were checked against measurements:
- **Fail-open isolation** — kept inside the process: each guard is loaded lazily and runs in its own try/catch, so a guard that fails to load or throws is skipped and the others still decide (`_test-claude-dispatcher-parity.js` P3 deletes `docs-guard.js` and the logbook Edit is still denied). What is lost: a guard that hangs now cancels every guard's decision at the 90-second hook timeout; a timed-out PreToolUse does not block the tool (fail-open). No guard runs checks.
- **Different dependencies** — irrelevant inside one process; each guard still reads its own state file.
- **Different complexity** — guards stay separate modules exporting an evaluation function; the dispatcher only routes.
- **Parallel is faster** — measured false for this workload: node start-up dominates. Medians on a 16-core machine: Edit 240 → 189 ms, Bash 188 → 186 ms, Read 153 → 96 ms (old = separate processes started in parallel, new = one dispatcher).

Invariants of the one-process dispatchers:
- All guards run even after one denies, so every blocking reason is returned in one pass.
- stdout printed by any module while guards run goes to stderr: the host reads stdout as one JSON object, and any other leading line turns the whole output into plain text (found by independent review when memory rotation printed during a concurrent session's lock).
- Each guard script keeps a standalone entry point for tests and audits.

## Version History

| Version | Key Changes |
|---------|-------------|
| 21.247.0 | D251: `core/rules-text.js` `RULE_REFERENCE` (**Working against a reference**) is one text used by the task contract and `WORKER_RULE_LINES`: settle what must match and what must be preserved, compare the current result with the reference before accepting, extending or combining, correct the mismatch that matters most and compare again; it replaces "Open named references before implementing", whose bug-fix half is now a line of its own; a worker looks once per batch of changes, not once per batch (`core/rules-text.js`, `shared-context.js`). verifying **When**: a known mismatch that can still be corrected is not left to the check; discussing Step 3: criteria name what must match and what must be kept, not a comparison (both hosts) |
| 21.246.0 | D250: work whose way of making was rejected starts over. New `scripts/start-over.js` (Codex wrapper in `codex-skills/starting-over/scripts/`) and skill `starting-over` on every host: `--keep` copies only the named files into a new folder outside the project, with its own git repository (one commit) and `.crabshell`; a file named in `--rejected-files` is refused; the old folder's path is changed to the new one in text files; names that did not come along, compressed files and files whose path could not be changed are listed; `BRIEF.md` is written. `--return --files` brings accepted files back, all or none, keeps a `.bak` and writes nothing when one of them changed since the start (hashes in `.crabshell/start-over/`). `core/handoff-brief.js`: messages are no longer left out over 9,500 characters (a brief sent through Orca has to fit into one request, 1 MB); the ones since the last hand-on (session state `handed-on`) and those the brief names stand on top with the question the worker settles first, the others in an appendix; struck-through criteria and skill lines are left out; any command that names a `BRIEF.md` holding the start-over mark hands work on, and that brief gets no path of the old ticket or records; the first hand-on after new messages names the skill to the coordinator. `core/user-messages.js` `splitMessages`, `briefTop`, `briefAppendix`; `core/turn-intent.js` `withoutOrcaNotices`. `core/rules-text.js`: the failure line starts over the first time a way of making is rejected. verifying: **Who looks first**; discussing: Out of Scope holds only what the user excluded (both hosts) |
| 21.245.0 | D249: on agy the user's messages come from its transcript. `core/user-words.js` also reads agy steps (`USER_INPUT`, `CHECKPOINT`), index version 3, and `personTexts` returns `signed` (the transcript says who sent each message) and `shortened`; `core/agy-transcript.js` `wholeTranscript` picks `transcript_full.jsonl` beside the given `transcript.jsonl`; `core/user-messages.js` `shortenedNotice` names the messages file once after each shortening, sent by `adapters/agy/pre-invocation.js` before any model call. |
| 21.244.0 | D248: Codex takes no text from `PreCompact`/`PostCompact`; `adapters/codex/session-start.js` (source `compact`) now always sends `core/compaction-context.js` `buildCompactionContext`, then notices and rules; `adapters/codex/post-compact.js` only keeps the compaction log; `PreCompact` is no longer registered and `adapters/codex/pre-compact.js` is removed; the "already restored" record leaves `core/turn-state.js`. `core/skill-flag.js` keeps the file of each opened skill (`files`) and `reopenSkillsText` names them after a compaction on Codex and Claude (`load-memory.js`); `core/work-gate.js` `skillsReadIn` finds every `SKILL.md` a command reads; the Skills line of `core/rules-text.js`; the skill check in the ticketing skill and `log-guard.js` opens the skill and the result again. |
| 21.243.1 | D247: `core/host-sync.js` `maybeStartHostSync` starts the worker through PowerShell `Start-Process` (`spawnOutsideCodexHook`) when a Codex hook on Windows starts it: Codex fails a hook whose spawned process is still alive at the time limit and ends that process. `removedHosts` (`~/.crabshell/host-sync-removed.json`): a host is noted before its uninstall and cleared after a verified install or rollback; `syncAgy`/`syncCodex` install a noted host again and `shouldAutoSync` runs when the note is newer than the last finished run. `syncCodex` at the target version refreshes links only (no remove/add) unless the source is a local marketplace. `CODEX_APPROVAL_NOTE` in the startup notice and the `sync-hosts.js` output. `hooks/codex-hooks.json` `SessionStart` timeout 10 → 30 s. |
| 21.243.0 | D246: handed-out work carries its originals. `core/user-messages.js` (new): the user's own messages of a session, whole and numbered; on Claude from the transcript per sender (`core/user-words.js` keeps the text and time of each message, `personTexts` exported, index version 2), elsewhere the prompts the session received (`inject-rules.js` `notePrompt`); all of them in `session-state/<key>/user-messages.md`. `core/subagent-context.js` adds them to the worker context in the room the other parts leave. `core/handoff-brief.js` (new; PreToolUse check `handoff-brief` on Claude, Codex and agy) puts them, and the criteria and plan skill lines of a ticket the brief names, under the heading of the file an `orca orchestration worker-start`, `task-create` or work-giving `send`, or a `codex exec`, is about to send. `core/rules-text.js`: **User's words** asks for the user's own words first in handed-out work and keeps restating everywhere else; **Scope & Integrity**: a correction never becomes a ban nobody asked for. `shared-context.js` `WORKER_PROMPT_CONTRACT`, ticketing (both hosts), the ticket template and codex-delegation follow |
| 21.242.1 | D245: `adapters/agy/pre-tool-use.js` prints `{}` (no opinion) instead of `{"decision":"ask"}` when no guard denies the call, also on an error (`hook-contract.js`: `preToolAskOutput` removed, `emptyOutput` used): `ask` made agy ask for approval of calls it does not ask about by itself, and `agy --print` refused web searches; needs agy 1.5.30 or later. `core/host-sync.js` `shouldAutoSync`: a host that failed for another installed copy is not counted as synced. `_test-claude-native-install.js` and `_test-codex-native-install.js` run with `CRABSHELL_NO_AUTO_SYNC=1` |
| 21.242.0 | Calm, evidence-first instruction wording (D244, I134). `inject-rules.js` `EMERGENCY_STOP_CONTEXT`: no alarm tag, capital-letter emphasis or presumed guilt; the stop and the read of `CLAUDE.md` stay, the recent turns and tool outputs are checked before the report, which names a broken rule without excuses or says plainly that none was broken. `core/rules-text.js`: **No sabotage** ends without the legal-risk threat, every prohibition kept, and `RULES` opens with `## Crabshell Rules (Core Principles Alignment)`. `core/claude-md-rules.js`: `LEGACY_MARKER_START` keeps `## CRITICAL RULES (Core Principles Alignment)` recognized, so a sync replaces such a block in place and `convertRules` gives both the same `AGENTS.md` heading |
| 21.241.0 | The goal comes first while working (D243). `core/held-work.js` `familyBrief` opens with the project goal, the discussion's Intent, what it adds and its Convergence Criteria, then [User] constraints, the current decision, unfinished tickets and Out of Scope; the Intent Anchor list and the next criterion are no longer in it (`projectGoal: false` for a worker). `core/workflow-context.js` asks to check the work against its goal after a shortened conversation. `core/rules-text.js`: **Handing out work** is **Goal first** and covers working alone; the commit question at the end of the work is back |
| 21.240.0 | Word lists, tone judgement, special cases and the long shell-command interpreter are gone (D242). `inject-rules.js` ranks logbook entries with `search-docs.js` `rankByWords`; `core/turn-intent.js` keeps only `userAuthoredText`. `core/shell-writes.js` is one short reader for `docs-guard.js`, `core/work-gate.js` and `core/path-policy.js` (`shellCallTargets`, `shellCallFiles`). `core/session-archive.js` (new) moves session logs unused for 30 days to `sessions/archive/`. The rules file is made at the first file change (`core/rules-text.js` `addMissingRules`), automatic host sync runs only from an installed plugin, and `core/completion-control.js`, `core/recovery-context.js` and `completion-control.json` are gone |
| 21.239.3 | The past records a message brings fit it (D241). `scripts/core/logbook-seen.js` (new) keeps, per session, the headings of the logbook entries its conversation holds: `resetLogbookSeen` at a start and a compaction (`core/memory-context.js`, `core/compaction-context.js`), `addLogbookSeen` for snippets, saves by hand (`append-memory.js`, `codex-memory.js`) and agy's Stop save, `noteSummarized` for an automatic save of one session's conversation (`core/delta-transaction.js`). `inject-rules.js` leaves only those out, where it took the logbook's current tail; `recentChars` and `recentLines` are gone from the task evidence. `extractKeywords` searches a word in one form, `closerForms` orders entries with an equal score by the word as written, and a message of assent and thanks alone (`saysOnlyAssent`) brings nothing at any length |
| 21.239.2 | Every session is saved and summarized when it ends, one that only asked questions included, on Claude and agy (D240). `scripts/core/session-intent.js` `inspectSessionTranscript` answers yes for any session with a user message; the check for a work request or a changed file is gone, and with it `core/agy-transcript.js` `inspectAgyEntry`. It also brings three memory and rules fixes (D240_T005). `core/memory-context.js` and `core/compaction-context.js` no longer leave the logbook, previous summary and knowledge list out for a session that holds work (`taskLoaded` removed; `composeMemoryContext` also says how much logbook it carried, recorded as `recentChars` and `recentLines`). `scripts/session-rules.js` (new, two SessionStart commands) sends `RULES` in pieces while the project files Claude reads hold none (`core/rules-text.js` `claudeSessionRules`, `rulesParts`). `inject-rules.js` `extractKeywords` takes words from `search-docs.js` `tokenize` and `stemToken`: two-letter words and prompts under ten characters count, short replies and orders without a subject do not; words of three characters or more in longer prompts stay as typed. While work is held, the recent logbook leaves room for the knowledge list and the open discussions. `_test-session-rules.js` added |
| 21.239.1 | Every session start makes the project's `.crabshell` folder when it is missing, whatever the session is for, on Claude, Codex and agy; the next message makes it in a session that was already open (D240). `scripts/init.js` `ensureStorage`, called by `load-memory.js`, both `session-start.js` adapters and `inject-rules.js` |
| 21.239.0 | D239: `core/rules-text.js` (`RULE_RARE_ERRORS`, also in `WORKER_RULE_LINES`; **Handing out work**: the parts reach the goal together and parallel never shrinks what gets tried; makers look once at what they make; VERIFICATION asks about the goal first), `shared-context.js` (`WORKER_PROMPT_CONTRACT`: work toward the brief's goal, another method within scope when the suggested one misses it, one look at what it makes for people to see), `core/shipped-conversions.json` (the new text); skills `discussing` (Approach), `ticketing` with `references/ticket-template.md` (dividing work, briefs, criteria, reviewers, replaced suggestions in Intent Fidelity), `verifying` (goal question, defects, report) and their Codex copies, `codex-delegation`; tests `_test-rule-wording.js`, `_test-shared-context.js`, `_test-subagent-context.js`. |
| 21.238.1 | D238: `core/claude-md-rules.js` (`RULE_HEADINGS`, `findOlderCopies`, `hasRulesSection`, `withCurrentRules`, code blocks, line endings; `removeLegacySection` deleted), `core/shipped-conversions.json` (27 texts added), `core/rules-text.js` (`syncHostRules`, `sessionStartRulesNotice`; every file that holds rules is judged), `adapters/agy/session-start.js`, `adapters/codex/session-start.js`, `inject-rules.js` (the first request for work writes `AGENTS.md` for Codex and agy), `rule-source-notice.js` (`OLDER_COPY_NOTICE`), `load-memory.js`, `core/progress.js` (`withoutHeldNames`, `namePattern`), `search-docs.js` (`PARTICLES` exported), `core/session-state.js` (`writeSessionState` makes the storage folder only with `create`) and its callers that record work, `counter.js`, `best-answer.js`, `core/guard-fires.js`, `core/post-compact-effects.js` (nothing written where the folder is absent), `core/session-intent.js` (a to-do list is not work, an agent is when it changed a file), `core/turn-intent.js` (a sentence that ends with a question mark), `core/notice-queue.js` (`create`), `adapters/agy/pre-tool-use.js` and `adapters/agy/hook-contract.js` (reading makes no folder), `core/plan-entry.js` (`isPlaceholderEntry`), `memory-worker.js` (atomic heartbeat), `core/experiment-scenarios.js` (scenario projects get the folder). |
| 21.238.0 | A ticket row marked departed from the plan is verified only with `approved by user: <what>, <YYYY-MM-DD>`; a refusal or a pending answer no longer passes. Rules converted into `AGENTS.md` are updated by later sessions and your own text there stays. New rules cover other agents' objections, reruns of passing tests, late corrections and the authority of newer instructions (D237). |
| 21.237.0 | Verification follows each requested outcome through real use. Tests and measurements support the observation. Unchecked criteria stay open for handoff (D236). |
| 21.236.0 | D234, D235: `docs-guard.js` `checkShellWrite` refuses a shell call that creates or changes a workflow document or its INDEX.md. It reads `core/shell-writes.js` `shellWriteTargets` (new): every path a command writes — the syntax reading behind `writtenShellPaths` together with the `analyzeBashCommand` reading of interpreter code and shell variables — each placed in the folder the command was in at that point (`folderWalk`: cd, pushd/popd, subshells), marked `remove` when the command only removes it and `unknownFolder` after a move that cannot be read; known folder variables come from `core/path-policy.js` `knownFolders` (also behind `resolveShellVariables`), `$PWD` is the current folder. A removal passes, a glob is compared with the documents on disk, a document folder as target counts. Reader changes shared with the work gate and path-guard: `parsePowerShell` keeps the last character of the word (one long word was re-read at every character), no entry reads over 1 MiB, `ed` and `patch` in `POSIX_SYNTAX`, `find -exec` / `xargs` with an in-place editor (`changesFiles`), PowerShell literal variables and .NET file writes, `analyzeCode` reads command-shaped text only when the code runs commands and reads comments, backtick strings and write calls by interpreter (`CODE_SYNTAX`); options are read by each tool's grammar (`readOptions` with `attached` / `digits` / `leading`, `PREFIX_SYNTAX` for xargs, sudo, env, nice, stdbuf, time, exec; `editsInPlace`); names upstream of a writing xargs come from `listedWords` (find starts, grep files, ls, echo, printf); a PowerShell statement may start with an assignment (`segment.assigned`) and `detectDialect` looks into blocks (`hasCmdlet`); `segmentWrites` gives the path the syntax builds (tar `-C`); `analyzeWindowsCommand` stops at `MAX_DEPTH`. `docs-guard.js` matches globs part by part without backtracking (`globPattern`) and lists the documents once per check; `core/work-gate.js` `workTree` keeps one lookup per folder per call. `core/tool-shape.js` `patchText` reads `apply_patch <<EOF` run through a shell as the patch. The Claude, Codex and agy PreToolUse adapters route shell calls to docs-guard; `checkTicketPlan` reads Codex `Add File` content like a whole write. `core/discussion-close.js` `USER_WORDS_SINCE` (2026-12-06) and `codex-docs.js` `carriedOver`: [User] lines of an older discussion become one pointing line. `_test-one-discussion.js` D1–D13 and E1–E13, `_test-shell-writes.js` D235 cases. |
| 21.235.0 | H041: `core/rules-text.js` Simple Communication gains the forward-slash path sentence (`CLAUDE.md` synced); printed paths go through `transcript-utils.js` `normalizePath` in `codex-docs.js`, `search-docs.js`, `codex-memory.js`, `claude-to-agents.js`, `migrate-obsidian.js`, `lint-obsidian.js`, `clean-memory.js`, `clear-claude-memory.js`, `install-codex.js`, `install-agy.js`, `sync-hosts.js`, `guard-experiment.js`, `utils.js` (`clean-claude.js` through its own `forward`); `_test-clear-claude-memory.js` compares the printed form. |
| 21.234.1 | H040: `skills/ticketing/references/ticket-template.md` Step B heading and first line — the Verify flow runs once for the whole discussion when the work of all its tickets is done (Pipeline stage 3d), and the ticket records what that run showed. |
| 21.234.0 | D233: `core/discussion-close.js` gains the shared lookups `openDiscussions`, `roundDone`, `newTicketProblem`, `untakenLeftovers`, `leftRows`, `carriedRows`, `carriedFrom`; Closing Check columns `Why not done` / `Next time` (a row left needs both; User decision optional; a row per carried-over item). `codex-docs.js`: `discussion` refuses while another is open (under `withStateLock` on the discussion INDEX), `--from=D###[,D###]` writes `**Carried from:**` and `## Carried Over`, `ticket`/`tickets` refuse a closed or round-done parent. `docs-guard.js`: `checkOneOpen` (new discussion file incl. Codex Add File, reopening by INDEX or frontmatter), new-ticket round check. `core/work-gate.js`: tickets of a closed discussion are not active. `log-guard.js`: `why: …; next: …` hands a gap on. `core/memory-context.js`: leftover line at session start when nothing is open. `core/rules-text.js` Workflows sentence; discussing/ticketing skills, pipeline, ticket template. `core/experiment-evidence.js` probe names the module file. New `_test-one-discussion.js`, `fixtures/one-discussion/`. |
| 21.233.0 | D222 T006–T011: `core/held-work.js` (new; held family from main-agent document writes via `doc-watchdog.js`, `familyBrief`, `heldInTurn`, `workKey`), `core/session-state.js` (`held` selection, `progress-looked`), `core/turn-state.js` (`progress-turn`, `progress-named`), `inject-rules.js` `selectTaskProgress` (held text on change, **Named Item**, Matching Tasks removed), `core/progress.js` (`wholeNames`, path tokens, held ID kept in the fast snapshot), `core/progress-sources.js` `memoryNote` (code spans and options masked, `READER_VERSION` 5), `core/memory-context.js` (`## Open Discussions`), `core/compaction-context.js`/`core/subagent-context.js` (`heldInTurn`), Claude and agy `post-tool-use.js` index refresh after a document write, `core/tool-shape.js` `isToolFailure` (Codex plain-text patch failure), `progress.js` resume (family text, `--max-chars` never exceeded), `guard-experiment.js` `--sources` multi-prompt sessions with `fixtures/plan-experiments` and `fixtures/plan-held`; `_test-held-work.js` (new). |
| 21.232.0 | H039: `skills/verifying/SKILL.md` + `codex-skills/verifying/SKILL.md` expected result by kind (program, document/slide), sources layered (goal only for purpose and Not now), judgment items as fixed yes/no questions, document/slide defect kinds and rendered sheets, defect vs note; `core/rules-text.js` + `CLAUDE.md` Verify and Workflows lines (defects wait for the user, notes stay in the report); `skills/ticketing/references/ticket-template.md` (reviewer brief judgment list, Improvement Opportunities), `skills/ticketing/SKILL.md` rule 8, `skills/hotfix/SKILL.md`, `codex-skills/hotfix/SKILL.md`. |
| 21.231.0 | H038: `skills/verifying/SKILL.md` + `codex-skills/verifying/SKILL.md` judge against the expected behavior written down first (ticket AC, the Intent Anchor items and Plan decisions it touches, or the request): is it there, does anything stop or spoil it, did something the change touches break; anything else is reported only, not a defect (was: anything strange by common sense); do not stop at the first error; numbers are evidence only. |
| 21.230.0 | H037: `core/rules-text.js` Simple Communication puts items with 2+ attributes in a table, one row per item, without being asked; other lists of 3+ items stay bullets (was: tables only on request); `_test-rules-and-injection.js` R3/R4 wording. |
| 21.229.1 | D232 separates skills opened in the session from skills loaded since compaction. Claude preserves AGENTS-only projects. The work gate excludes parent folders from file entries and the log guard requires a final verdict. Guard predictions and decision citations updated. |
| 21.229.0 | D232 removes phase tracking, automatic continuation and document watchdog warnings. Discussion plans and tickets handle further improvements. Interactive Claude reviews every user-started answer by default. Restored rules and guard decision audits, independent task and snippet selection within shared limits, conditional resume reminders and more precise work gate path checks. |
| 21.228.0 | D231 moves document chores into `codex-docs.js` for Claude and agy as well as Codex: one call creates a D/T/H with the skill templates and its INDEX row; `tickets --parent=D###` reads the Plan `**Tickets:**` block (`core/plan-entry.js` `planTickets`), checks every entry before writing, refuses in-batch duplicate titles and fills the discussion Related cell; `core/doc-types.js` `documentCommand` recognises the call (also behind `cd`/`VAR=` prefixes) and `documentPathsIn` reads the paths printed on their own lines, which the Claude, Codex and agy PostToolUse adapters record in doc-watchdog for the work gate (agy falls back to a folder snapshot when output is missing); NFC slugs, `--skills` dash stripping, newline-safe INDEX appends; `lint-obsidian.js` escaped links. |
| 21.227.0 | D230 improves prompt-cache efficiency: `core/subagent-context.js` places shared static blocks (`Anchor`, `WORKER_PROMPT_CONTRACT`, `SUBAGENT_CHECKLIST`, `Concept`, `Goal`) before dynamic per-worker blocks while preserving D219 uncut fixed rules; `core/turn-state.js` adds session-scoped `prompt-dedup` (`filterAnchor`, `filterSessionSections`, `forgetPromptDedup`) and 60s `compact-restored` markers (`noteCompactionRestored`, `wasCompactionRecentlyRestored`, `forgetCompactionRestored`); `inject-rules.js` suppresses repeated anchors/workflow/ticket warnings across turns until changed or compacted; `adapters/codex/session-start.js` skips duplicate `compact` output when `PostCompact` restored within 60s; `core/memory-context.js` slims `source === "resume"` by omitting already-loaded bulk sections (`project`, `previous`, `recent`, `knowledge`, `digest`); `adapters/agy/session-start.js` propagates `compact`/`resume` source; `_test-prompt-cache-dedup.js` added. |
| 21.226.0 | D229 compresses `RULES` (-43.8%, 7,744c), fixed `SubagentStart` worker context (-52.4%, 2,582c; 4 core rules), and exposed skill `description` metadata (-33.2%); integrates I121 anti-misuse design/planning principles into `RULE_CODE`, `core/plan-entry.js`, and `discussing`; unifies `plan-entry.js` last-match parsing; fixes PowerShell here-string/JS `=>` and `$()` parsing in `shell-writes.js`; tightens `work-gate.js` sibling-file scope checks while exempting subagents from skill-reopen loops; defaults `best-answer.js` to `mode: "tools-only"`; skips subagents in `rule-source-notice.js`; unwires `skill-check` and `regressing-guard`; adds `agy` model attribution (`transcript-utils.js`, `agy/hook-contract.js`) and queued `PreInvocation` advisory delivery. |
| 21.225.1 | D228 hardens cross-host sync (`--marketplace` scoped Codex listing, `agy` auto-rollback, cross-manifest consistency, lock-recheck, `noticeResults`, `local-marketplace` bridge pre-refresh), manual installers (`install-codex.js`, `install-agy.js`), and goal snapshot/notice budget edges (`turn-state.js`, `project-memory.js`, `memory-context.js`). |
| 21.225.0 | D227 adds opt-in automatic cross-host plugin sync on `SessionStart` (`core/host-sync.js`, `scripts/sync-hosts.js`, `/crabshell:sync-hosts`, `codex-skills/sync-hosts/scripts/sync-hosts.js`, `install-codex.js` native refresh, `install-agy.js` pre-uninstall checks) and fixes all 6 D226 goal edge cases across `project-memory.js`, `memory-context.js`, `compaction-context.js`, `turn-state.js`, and `inject-rules.js`. |
| 21.224.0 | D226 introduces user-confirmed project goals in `.crabshell/project.md` (`core/project-memory.js`), shared across Claude/Codex/agy SessionStart, compaction (with `boundContext` `half <= 0` fix), subagent context (worker-scoped goal + saturation protection), change-only prompt diffs (`turn-state.js` `goal-sent`), `progress.js` board/resume, `codex-docs.js --goal`, and D/T/H/I + 4-path `setup-project` skills (including new `codex-skills/setup-project`), with no mechanical goal length caps outside real host limits. |
| 21.223.0 | D225 shares guidance on domain methods with workers. The parent adjusts assignments as evidence changes and integrates independent fixes before review. |
| 21.222.1 | D224 aligns Codex skill selection with Claude and agy. A discussion holds the plan and directly parents its tickets. Existing P logs remain available. |
| 21.222.0 | D222 adds `/crabshell:progress` and task-specific recall. It reads existing documents and logbooks, links changes to evidence and restores the selected work when the index is current. |
| 21.221.1 | H035: `scripts/install-codex.js` sets the top-level `sandbox_mode` in `~/.codex/config.toml` to `workspace-write` when it is missing (backup first; `--sandbox=<mode>` sets it even when present), so `codex exec` started without `--sandbox` no longer runs read-only; `core/codex-sandbox.js` (new) `ensureSandboxMode`; `_test-codex-sandbox.js` (new) |
| 21.221.0 | D221: `core/rules-text.js` Common Sense (sensible work only), Take Pride removed, Depth (highest bar for what was asked), Verify (one review list, advisor, fix worker, separate reviewer, report; no second round; small fix or no workers: parent fixes and re-checks once), INTERNAL TASK CONTRACT evidence line, Speed and batching verify wording, Workflows (no hotfix detour), Anti-Deception / answer check (3) / not run for real (check, then state plainly), answer-check tail, Advisor line; `shared-context.js` worker contract (fix worker and reviewer roles); `skills/verifying` + new `codex-skills/verifying`; ticket template Step B and skill-check wording, `skills/ticketing`, `codex-docs.js`, `codex-skills/ticketing`; `skills/regressing` (+ anti-patterns, cycle-verification); `skills/hotfix`, `codex-skills/hotfix`; `log-guard.js`, `core/special-case-notice.js`, `core/completion-control.js` messages; tests `_test-rule-wording.js`, `_test-rules-and-injection.js`, `_test-work-gate.js`, `_test-special-case-notice.js` |
| 21.220.1 | D220_T001 follow-up: `core/work-gate.js` `ignoredOutputs` asks `git check-ignore --stdin -z` (NUL-separated), so a git-ignored output with a non-ASCII name passes too (before, git quoted such a path and it stayed blocked); `codex-skills/ticketing/SKILL.md` and `codex-skills/hotfix/SKILL.md` carry the 21.220.0 work-gate explanation |
| 21.220.0 | D220: `core/work-gate.js` finds which active documents plan each write (`planEntries`, `workTree`, `targetView`, `ignoredOutputs`): a folder entry ending in "/" (two levels or more) covers its whole tree, a file in a git worktree nested in the project matches by its path inside that worktree, a file no document plans passes when git, asked in the work tree that holds it, ignores it, and only a planning document's skills are required (before, the last written document's); `core/shell-writes.js` reads write targets from a per-command grammar table (PowerShell cmdlets and aliases with PowerShell quoting and path parameters, `find` start paths, `cd`/`Set-Location` base, `New-Item -ItemType Directory` writes no file); new `memory-worker.js` saves pending memory in a detached process that hooks start (`claude -p --safe-mode` Haiku summarizers, lock and failure record), and the memory notice reaches the model only when that worker failed or stalled; `rule-source-notice.js` names Crabshell's managed rules block for a [Project] line copied from it |
| 21.219.1 | D219_T001: `core/subagent-context.js` `fitContext`: when the worker context is over its 9,500-character cap, the worker contract and rules at the end stay whole and the parts before them are shortened (project concept, then task scope, then regressing state, each marked `...`); before, the end was cut, rules first. Claude and Codex share it |
| 21.219.0 | H034: `core/rules-text.js` **Batching** becomes **Speed and batching** (parent and workers): always, in everything done for the request, look for the most efficient, smartest way (the user's waiting time is a cost), so the whole request finishes soonest with the result, rules and checks unchanged; run independent work in parallel (known trial options included; workers only where delegation is allowed) within memory and machine limits, add no run the result does not need, read what is finished instead of waiting, never redo a worker's work; the duplicate "Run independent parts in parallel" leaves the task contract |
| 21.218.1 | H033: `core/rules-text.js` **No sabotage** set to the user-confirmed text: the decline allowance, the reply-only clause and Claude's added "without first asking" are removed; a limit or exclusion of your own is never written where other sessions would follow it as a rule, and that never excuses hiding: undone or handed-off work is reported and recorded as work still to do |
| 21.218.0 | H032: `core/rules-text.js` **No sabotage**: do everything you can now and to the end without first asking, a similar version of a declined part included (another way when blocked, at least similar when not the same); pass only what you truly cannot do to another agent, request unchanged; never write what you will not do (your limits or exclusions) into a document, brief or instruction file |
| 21.217.1 | D218_T002: `core/rules-text.js` Simple Communication: on Codex and agy (no answer check at Stop) an answer ends with exactly one conclusion sentence; `_test-d-parent-tickets.js` C1 passes `--ac`, `_test-d-t-skills.js` RU2 reads the current wording |
| 21.217.0 | D218: `best-answer.js` Stop question asks for corrections only (at most 3 bullets) and one closing sentence, no ✓; `core/rules-text.js` drops the verdict and banter lines, Own it plainly/When criticized (apology, no excuses, fact claims checked, one designed prevention proposed and asked), real-feature check in Batching/VERIFICATION, adopted work, sourced numbers, confirmed restatements; skills, ticket template, Codex copies; discussing Rule 8; tests read constants, length caps removed; release step 6c |
| 21.216.5 | H031: `core/rules-text.js` "Before every answer" (5) Thought through applies to answers as well as fixes: think it through instead of going ad hoc, address the root cause and every case of the same kind with one general rule, not only the spot that was pointed out. |
| 21.216.4 | H030: `core/rules-text.js` "Before every answer" checks (4) Whole and (7) Concise merge into one (4) Whole and concise: deliver every requested item without shortcuts in the fewest words, name a difference from the request only when there is one, and cut what is not needed to verify, answer or act. Six checks. Block 9,726 characters. |
| 21.216.3 | H029: `core/rules-text.js` "Before every answer" checks reworded after a Neon review: (1) narrows the gap between each other's intent and states and asks only when a reading could change the result; (2) names what a critical re-read must find; (3) covers factual claims about files, state or behavior, allows "unverified", and never confirms a user's or worker's claim unchecked; (4) differences are listed and not marked done; (5) applies to fixes and designs without expanding scope; (6) the skill is followed, not just read; (7) keeps details needed to verify. `_test-rule-wording.js` W6 limit 9,800 (block 9,717). |
| 21.216.2 | H028: `core/rules-text.js` "Before every answer" (7) Concise reads "state each required fact once in the fewest words; cut repeats, process recaps, hedges, and any raw log, status, or detail not needed to answer or act" (definition from a Neon consult). Block 9,378 characters. |
| 21.216.1 | H027: `core/rules-text.js` "Before every answer" checks (1)–(5) get back the wording the D207 compression (9f44e83) cut, copied from 2bc21c0: (1) from UNDERSTANDING-FIRST ("gap between intent and model is closed"), (3) "nothing is agreed to because the user or a worker said it", (4) "no corner cut", (5) the full sentence; (7) Concise now means fewest words for the needed facts (no repeats, unasked status or pasted logs). `_test-rule-wording.js` W6 limit 9,000 → 9,500 (block 9,304). |
| 21.216.0 | H026: `core/rules-text.js` Simple Communication ends a reply with a clickable link (file path or URL) to each viewable result; Documents, Waiting is not work and Verify like the user lose wording other rules already carry, so the block stays 8,993 characters. |
| 21.215.0 | D217: git worktrees are recorded and cleaned up with the user's answer. `core/worktree-check.js` (new) reads linked worktrees from git's own files (no git process) and tickets' `## Worktrees` lines; `core/worktree-notice.js` (new) announces a new worktree after a shell or Agent call and, when the last ticket of a discussion ends, asks once to check each worktree still on disk and offer cleanup (queued in `core/notice-queue.js`, new, shown before the next model call on Claude, Codex and agy; `special-case-notice.js` uses the same queue); docs-guard blocks closing a discussion while a recorded worktree remains without removal or a dated keep decision (`core/discussion-close.js` `worktreeProblems`); session start lists linked worktrees on startup; the ticket template, ticketing Rule 7 and the Pipeline say when to record and ask. |
| 21.214.1 | D216_T002: a worker in its own git worktree has no `.crabshell/` documents (git-ignored) and no Crabshell guards: the ticketing skills (Claude, Codex) and the ticket template say its brief carries the ticket's Implementation Details and numbered criteria as text, and the parent checks and updates documents in the main folder; the worker contract (`shared-context.js`) tells a worker to ask the parent for a named document its folder lacks instead of guessing. |
| 21.214.0 | D216: the discussion → ticket pipeline is checked end to end. `core/discussion-close.js` (new): a discussion closes (INDEX row, frontmatter or a status-change log entry) only with a `## Closing Check` table that has a row per Intent Anchor item, log entry and ticket, unverified tickets left with a dated user decision (docs-guard, Claude/Codex/agy). New D tickets need numbered criteria (`AC1:`, docs-guard and `codex-docs.js`); a numbered ticket is verified only with a pass/left line per criterion, gaps handed on, Intent Fidelity as a table and no empty Final Verification sub-heading (log-guard, now on Codex and agy too). `core/index-rows.js` `indexStatusChanges` reads edits of part of a row against the file and Codex patches. `core/work-gate.js` stage 3c: a file the active ticket's Implementation Details (or hotfix's Fix) does not name is blocked. Regressing discussions take new IA/Out of Scope lines and the Closing Check. Skills: one Pipeline table (discussing), decisions change the body, investigations close when answered; rules: advisor only when stuck or before a hard-to-reverse choice, never in workers (`shared-context.js` worker contract). |
| 21.213.2 | D214 follow-up: a subagent can open a skill for its own edits. `core/skill-flag.js` records a subagent's Skill call (`agent_id`) under that subagent, and the work gate counts the main agent's skills plus the editing subagent's; the main agent's compaction clears only its own list. On Claude a read of a skill's SKILL.md also opens it (for a subagent without a Skill tool), and a subagent's block names the Skill tool and the SKILL.md to read (`work-gate` `claudeSkillDirs`, `skillFileIn`); each subagent's skills are in their own state file. `core/shell-writes.js` `writtenShellPaths`: downloaders write only their output option; option values and chmod modes are not files. |
| 21.213.1 | D215 follow-up: the special-case notice names the line on every host. Only Claude's write record carries line numbers; for agy edits and Codex `apply_patch` the notice reads the edited file back and finds the added line (`core/special-case-notice.js` `withLineNumbers`); an unreadable file keeps the place without a number. |
| 21.213.0 | D215: one-case edits are flagged. `core/special-case.js` (new) reads four shapes (literal appended to a condition, ternary bypass, item added to an exception list, two-name path pattern); `core/special-case-notice.js` (new) queues at PostToolUse and shows one line per prompt before the next model call (Claude PostToolBatch, Codex PreToolUse, agy PreInvocation), skipping subagents, test files and a filled Kind line; `/crabshell:finding-special-cases` and `scripts/special-cases.js` (--diff, --all); rules define a problem by the broken assumption; hotfix and ticket templates get a Kind line; `core/once-notice.js`, `core/doc-types.js` `documentPathIn`, `tool-shape` Update File lines, `home-path-notice` `diffLines`; guard-experiment `setupBlocking`, plan-entry `isNoneEntry`, check `skills-loaded-record`. |
| 21.212.1 | D214 follow-up: `core/work-gate.js` `skillFolders` returns `installed` and `skillFile`; on Codex and agy the missing-skill block names the SKILL.md file to read (those hosts count a skill as open only when its file is read). USER-MANUAL: hotfix creation and `CRABSHELL_GUARDS_OFF` host wording. |
| 21.212.0 | D214: `core/work-gate.js` (new; `work-gate` in the Claude, Codex and agy PreToolUse adapters): in a project with Crabshell documents, a project file edit (file-write tools, Codex `apply_patch`, or a shell command that writes a file — `core/shell-writes.js` `writtenShellPaths`) needs a ticket or hotfix this session wrote that is still open, and the skills its Skills line lists opened first (a skill not installed on that host is named, not required). Hotfix (H) documents are creatable again (`core/doc-types.js`, `codex-docs.js hotfix --skills`, `skills/hotfix`, `codex-skills/hotfix`); docs-guard blocks a new hotfix without a Skills line and now also runs on Codex. Recorders: Codex PostToolUse (doc writes, `codex-docs.js` output paths, SKILL.md reads), agy PostToolUse (doc writes, skill reads), Claude `prompt-expansion.js` (slash-command skills, `skills-loaded-expansion`); `completion-controller.js` `respond`. `core/rules-text.js` Workflows, When criticized and Documents lines; `core/plan-entry.js` reads `- none: <reason>` as no skill; guard-experiment keeps work-gate off unless it is the guard measured. |
| 21.211.0 | `core/rules-text.js` **Asking & Human Oversight**: never ask what the conversation, files or data already answer; look them up first (the discussing skill had this, the global rule did not). |
| 21.210.0 | `skills/discussing/SKILL.md` and `codex-skills/discussing/SKILL.md` **Interview**: no generic first question. Claude fills the five slots from what the user already said in the conversation, then the files and earlier documents; it never asks in general terms what to do, what the goal is or what result is wanted, and asks only about a still-open slot, stating its current reading first (one concrete question; a choice as two options with costs). The textbook-answer filter asks which concrete case is meant, as two readings to choose from. |
| 21.209.0 | D213: `skills/discussing/SKILL.md` and `codex-skills/discussing/SKILL.md` **Interview** block replaces the D212 short interview: one question per round from the previous answer's biggest open branch, open first question with no guess, textbook-answer filter, two balanced options with costs (none marked recommended), no fixed cap (round-8 check, stop after 3 rounds without a decision), 6-line restate and one undiscussed trade-off probe, vague consent is not a yes, D document written after the explicit yes or with blockers when the interview stops, nothing asked when nobody can answer; convergence question skipped when the request states the criteria; Codex skill gets `--out-of-scope`. |
| 21.208.0 | I112: `core/rules-text.js` PRINCIPLES and `WORKER_RULE_LINES` get **No sabotage** (declining for your own standards is fine and said plainly; hiding work, adding unasked constraints, quietly leaving things out or spoiling a result is never allowed; what Claude will not do goes unchanged to another model the user works with). |
| 21.207.0 | D212: `skills/discussing/SKILL.md` Out of Scope question, short interview (only when the why, success or out of scope is missing and readings differ; one AskUserQuestion call, at most 5 questions, open first question with no guess, two balanced options with costs, one probe before the Plan is confirmed), `## Out of Scope` template section, new-session hint in Step 5; `scripts/codex-docs.js` discussion template `## Out of Scope` (`--out-of-scope`, default `- none stated`). |
| 21.206.0 | D211: `core/rules-text.js` User's words and Own it plainly (PRINCIPLES, `WORKER_RULE_LINES`), New instructions, repeated lines removed, contract five fields; user-quote-guard deleted (`core/user-quote.js`, its test; `documentPath` moved to `rule-source-notice.js`); `core/completion-control.js`/`core/recovery-context.js` store and show no request text; `adapters/agy/stop.js` no Request line; templates and `codex-docs.js` ask for generalizations; summarizer agents; `clean-memory` English. |
| 21.205.1 | D210: `counter.js` `adoptLegacySession` + `core/session-delta.js` `adoptLegacyEntry` move a running session's L1 files and `sessionDelta` entry from the 8-char key to the 12-char key, so the first save after the 21.205.0 update does not re-queue the whole transcript; `core/memory-context.js` `isSessionL1` recognizes the old key; `_test-session-key-upgrade.js` added. |
| 21.205.0 | D209: host-specific Codex/agy rules sync (`AGENTS.md`/`GEMINI.md`) and `RULES` via `extraContext` outside the 9,500-char SessionStart memory budget (Codex `additionalContextLimit: 5000`); safe `claude-md-rules.js` heading/marker handling; incoming-content `docs-guard.js` investigation Constraints check; hardened `clean-memory` (live `.lock`/`.tmp`/`.steal` preservation, memory-index lock, partial-failure continuation, `.l1.jsonl`/`.raw.jsonl` 30+ day bundling) and `clean-claude` (timestamped `settings.json` backup, `Edit(//...)` under `CLAUDE_CONFIG_DIR`, `--apply`/`--rule` validation); `delta-transaction.js` empty `delta-jobs/` removal; `counter.js` `saveCountSkipTools` (default `["Poll"]`) and 7 uncalled subcommands removed; `inject-rules.js` once-per-session snippets and `rulesInjectionFrequency` removed; `session-intent.js` mutating-tool persistence over trailing question; `agy` Stop queue cleanup/rotation/L1 isolation, PostToolUse `skillArgs`, multi-hunk `edit_file`, Codex `apply_patch` `logbook.md` protection; 12-char SHA-256 session keys (`SESSION_KEY_LENGTH: 12`) with 8-char fallback; `web-guard` `searchTools` order/exclusion; `.crabshell/guard-record.json` updated; dead code (`legacy-migration.js`, `core/host-tool-result.js`, legacy `extract-delta.js` markers, unused helpers) removed; `init.js` `.crabshell/README.md` updated; `doc-types.js`/skills/lint aligned; `_test-agy-adapters.js` and `_test-d209-t003.js` added. |
| 21.204.0 | D208: replaced `skills/clear-memory/` with user-only `skills/clean-memory/SKILL.md`; added `scripts/core/memory-usage.js` (script-derived `.crabshell/memory/` usage classifier, no hardcoded leftover list), `scripts/clean-memory.js` (read-only preview, non-destructive move to `.crabshell/backup/<YYYYMMDD_HHMMSS>/memory/` via `core/claude-backup.js`, finished-only `delta-jobs/` cleanup, and `counter.js compress`), and `scripts/_test-clean-memory.js`; updated `scripts/init.js` and docs. |
| 21.203.0 | D207: `core/rules-text.js` (single rule source, `WORKER_RULE_LINES`, `hasCurrentRulesBlock`, `sessionStartRulesNotice`); `CLAUDE.md`; `core/first-turn-context.js`, `inject-rules.js`, `shared-context.js`, `core/subagent-context.js`, `best-answer.js`, `codex-doctor.js` (turn-state-only prompt injection; `skills/codex-delegation/SKILL.md`); `adapters/{codex,agy}/session-start.js` (once-per-session rules injection when missing/stale); `rule-source-notice.js`, `core/execution-lifecycle.js` (auto-memory channels removed); new `core/claude-backup.js`, `clean-claude.js`, `clear-claude-memory.js`, `skills/{clean-claude,clear-claude-memory}/SKILL.md`; `web-guard.js`, `core/transcript.js` (ordered `searchOrder` `exa → tavily → gemini → gpt → WebSearch`); `docs-guard.js`, `core/skill-flag.js`, deleted `skill-tracker.js`, `constants.js`, `core/limits.js`, `adapters/{claude,agy}/post-tool-use.js` (skill-first write gate removed; E7 Edit/Write regressing discussion guard); `core/path-policy.js` (Write/Edit cross-project `.crabshell/` block, `append-memory.js` hint); `core/doc-types.js`, `regressing-guard.js`, `core/workflow-context.js`, `codex-docs.js` (D/T/I/K creation only), `skills/`, `codex-skills/`, `claude-agents/`, plugin manifests. |
| 21.202.0 | D206: `shared-context.js` (`WORKER_PROMPT_CONTRACT` image-look parent handoff); `skills/verifying/SKILL.md` (one-script sound measurements + combined sheet on doubt); `doc-watchdog.js` (`warnedAt` once-per-stretch notice, batch wording); `core/plan-entry.js` (`planProblem` combined missing Reader Structure + design lines); `log-guard.js` (combined unfinished sections + skill-use reason); `core/path-policy.js` (per-session per-target-project `path-advisory` state, Claude + Codex); 12 skill files updated for batched work and design-line alignment. |
| 21.201.0 | D205: `shared-context.js` (`CHECKLIST_LINES` `- Batch:` shared line, `WORKER_PROMPT_CONTRACT` batching sentence); `skills/verifying/SKILL.md` (batched App/Game verification and fix-together loop); `core/rules-text.js` + `CLAUDE.md` (batched VERIFICATION sentence); `skills/ticketing/references/ticket-template.md` (batched worker brief); `counter.js` (`DEFAULT_INTERVAL` 15→30, `check()` skips `agent_id`); `doc-watchdog.js` (`recordEdit`/`gateEdit` skip `agent_id`). |
| 21.200.1 | Follow-up to D204: the ticket template and the Codex ticket now say to write "none" under `## Skill Use` when the discussion's Skills line is none (it said to leave the section empty, which clashed with ticketing Rule 8); STRUCTURE.md describes the new log-guard and docs-guard checks. |
| 21.200.0 | A discussion's Plan names the skills the work will use and how (`**Skills:**`, one `- <skill>: <how>` line each; discussing and ticketing are not listed; `none: <reason>` counts), and a new ticket needs that line. Each ticket gets a `## Skill Use` section: per listed skill a `Result:` line (what the skill produced and where) and a `Check:` line from the checker who opened that result and compared it with the skill (`→ match`, or `→ mismatch: <where>`; after a fix a new Check line, the last one counts; after three mismatches, stop and report). log-guard blocks `done` without a Result and `verified` until each skill's last Check is `match` (Claude only; Codex and agy get the template and the new-ticket check). Tickets whose discussion has no Skills line are not checked (D204). |
| 21.199.1 | `/crabshell:install-codex` replaces a link left pointing at a deleted plugin version (a removed version folder after an update) instead of stopping with EEXIST: `scripts/install-codex.js` checks the link with lstat, which does not follow it. |
| 21.199.0 | Skill text trimmed (D203): incident notes, copies of always-loaded rules and dead references removed from the Crabshell skills (`skills/`, `codex-skills/`, `commands/install-codex.md`; 241 lines out, 85 in). Regressing keeps its steps and three rules (user intervention only at the end, early termination, question-save-continue); its references `document-structure.md` and `user-interaction.md` are removed (same content as SKILL.md). Ticketing rules are renumbered 1-11. `/crabshell:status` reads the per-session counter and skill flag (`session-state/<sid8>/`). Skill descriptions are unchanged. |
| 21.198.0 | The question after every answer is one short line that points to the per-prompt checklist ("Best answer? Check it against the 'Before every answer' line of the checklist; if one fails, rewrite the whole answer; if none does, reply only ✓.", with the bestAnswer.language in parentheses when set). The checklist's "Before every answer" line now defines the seven checks (understood, best, checked, whole, thought through, skill, concise) and says a failed check means rewriting the whole answer once, never a correction note added after it. |
| 21.197.0 | The UNDERSTANDING-FIRST rule is back in the CLAUDE.md rules block, word for word as v21.99.5 had it (removed in v21.106.0 when D110 replaced it with an internal task contract): before any action Claude tells the user what it believes they intend, and when its reading may differ from what they meant it asks them to confirm or correct it first. The per-prompt checklist gets one line pointing to it. |
| 21.196.0 | New `/crabshell:install-agy` (Claude Code command, `scripts/install-agy.js`): installs the Claude-installed Crabshell into Antigravity CLI (`agy`) with its agy hooks, replacing a copy brought in by `agy plugin import claude` (which converts Claude's hook file, so memory, the turn rules and the document guard stayed off in agy), and checks that agy lists it with this copy's hooks. Run it again after each Crabshell update. |
| 21.195.0 | D202: Crabshell runs in Antigravity CLI (`agy`, Gemini): `agy plugin install <crabshell folder>` loads project memory at session start, the turn contract on each prompt, the 20 skills, the `.crabshell` path and document guards, and saves each working session to `logbook.md` at Stop (a plain summary of the request, tools and outcome; agy has no summarizer agents). New `.antigravity-plugin/plugin.json`, root `hooks.json`, `scripts/adapters/agy/`, `scripts/core/agy-transcript.js`; the Claude summarizer agents moved to `claude-agents/` (declared in `.claude-plugin/plugin.json`) so agy does not reject their `model: haiku`. Claude and Codex hook output is unchanged |
| 21.194.1 | Dead code removed (found with the finding-dead-code skill): the unwired Claude `pre-compact.js` and `post-compact.js` and their tests, the test-only `core/orchestration-policy.js`, uncalled functions and constants (`collectMcpServerNames`, `findL1ForTimestamp`, `listSessionStates`, `legacyClaudeStopReasons`, `isBackground`, `getMemoryDir`, `MEMORY_ROOT`, `DELTA_INSTRUCTION`, `ROTATION_INSTRUCTION`, `findSearchMcp`, `extractStatusFromRow`, `extractIdFromRow`, `extractMemoryPathsFromCommand`, `homePathLines`, `findUserWords`), the never-set `deltaProcessing` flag and its `extract-delta.js mark-processing` command, and fixtures and test lines left from the removed verification runner (about 1,500 lines). Hook behavior is unchanged, except that a leftover `deltaProcessing: true` in an old memory index no longer hides the memory-save notice |
| 21.194.0 | D201: new `skills/finding-dead-code/SKILL.md` and `codex-skills/finding-dead-code/SKILL.md`. New `finding-dead-code` skill (Claude and Codex): finds what a project no longer uses in any language or layout — files, functions, exports, branches, fields, config keys, check code (tests, check scripts, fixtures, CI steps) and docs — from the entry points the project declares, with evidence per item |
| 21.193.0 | D199: `core/rules-text.js`, `CLAUDE.md`, `shared-context.js`, `core/first-turn-context.js`, `inject-rules.js` `DELEGATION_REMINDER` (one direct-use VERIFICATION line pointing to the verifying skill; "Match method", "Predict -> run -> compare" and `run-verify`/`--changed` removed); `skills/verifying/SKILL.md` rewritten (direct-use by kind); deleted `skills/verifying/{references,scripts}/**`, `.crabshell/verification/**`, `scripts/build-released-launchers.js`, `scripts/testlib/runner-project.js`, runner tests; `core/completion-control.js` (`noteSubagentStart`/`Stop`, `prepareParentCheck`, `recordParentObservation`, `adoptRecordedPass` removed; active-workflow block kept), `completion-controller.js`, `subagent-context.js`, `hooks/hooks.json`, `hooks/codex-hooks.json` (`SubagentStop` unwired); removed `verification-sequence.js`, `core/{rerun-guard,overlap-guard,resource-guard,pending-inputs,commit-reminder,runner-sync,command-observation,check-history,project-state,manifest-cache,declaration-guidance,overlap-text}.js`; `isGitCommit`/`isToolFailure` moved to `core/tool-shape.js`; `doc-watchdog.js` `isCodeFile`; removed `dispatch.oneHookCall`, `limits.RUN_SNAPSHOT_MAX_AGE_MS`, `memory-budgets.RECOVERY_CHECK_COMMAND_CHARS`; `skills/status/SKILL.md`; `codex-skills/{ticketing,regressing}/SKILL.md`; `.crabshell/guard-record.json` |
| 21.192.0 | D198: `core/rules-text.js` VERIFICATION/Anti-Deception/Workflows (once per finished batch, use the app first); `shared-context.js` `CHECKLIST_LINES` (`parentOnly` Verification, `workerOnly` Checks, `userTypedOnly` self-question, `NON_USER_CHECKLIST`), `ORCHESTRATION_DEFAULTS`, `WORKER_PROMPT_CONTRACT`; `core/first-turn-context.js` app-first line; `inject-rules.js` `isUserTypedPrompt` swaps to `NON_USER_CHECKLIST` and updates `DELEGATION_REMINDER`; `core/declaration-guidance.js`, `core/commit-reminder.js` and runner `main.js` reminder/failure lines; `core/completion-control.js` `noteSubagentStart`/`subagentStarts` (unchanged content identity keeps parent evidence, Claude via `subagent-context.js`) and failure Stop message; `best-answer.js` `isUserStartedTurn` (`core/prompt-origin.js` + `userAuthoredText`); ticket template, verifying and regressing docs |
| 21.191.3 | D196 (I102): runner `ignored.js` `ignoredFolders({ keepFile, keepFolder })` records ignored files and a name hash per walked folder (`listings`), asks `git check-ignore` only for a changed folder's new names, `learn()` at restat; `snapshot.js` `walk` skip for files, `listUnder`, `leftOut` in `changedFiles`/`projectChanges`; `project-state.js` `declaredReads`; `manifest.js` discovery copies a boolean `exclusive` |
| 21.191.2 | D195: `refine-raw.js` `processToolUse` keeps a call's description as `desc` and drops calls with no input; `noticeText` leaves out host elements (`NOTICE_HOST_ELEMENTS`); `extract-delta.js` shows `desc` |
| 21.191.1 | `refine-raw.js` `latestTs` doubles its read of the L1 end until a whole line with a time is in it; `refineRawSync` reads it only when the appended part holds a delivered-late line |
| 21.191.0 | D194 (audit I100): `refine-raw.js` `processUser` drops `hidden` entries and turns other senders' entries into `notice` lines, `processAttachment` keeps queued human messages, `tool.skill`; `extract-delta.js` `readSessionL1` with `sessionDelta[key].committedL1`; `counter.js` duplicate scan on new L1 only; `core/file-lock.js` `_contendedHolds`; `core/subagent-context.js` `pluginAgentTypes`/`isPluginAgent`, `core/completion-control.js` `isPluginAgentStop`; `inject-rules.js` `countKeyword` and pronoun stop words, `core/turn-state.js` `filterRepeatedSections`, no index lock at frequency 1; `verification-sequence.js` `recordVerification` decides before the lock, `verification-record` accepts shell calls, `doc-watchdog.js` `gateEdit`/`recordEdit`; `core/manifest-cache.js` `withHookCache`/`readManifest`/`expandedEntries`, `core/dispatch.js` `oneHookCall`, Codex `withCommand` WeakMap, `declaration-guidance.js` `hintShown` |
| 21.190.0 | `core/user-words.js` `findUserQuotes` (in-order quotes, index `user-words-index`, sources b-d) with `findUserWords` kept; `core/user-quote.js` `readQuotes`, `quoteForms`, `holdsInOrder`, `tagBody`, deadline shared by `lookUp`; `rule-source-notice.js` `plain`, `lineForms` (D193 T005-T007) |
| 21.189.0 | `core/rules-text.js` Scope Preservation and Common Sense (D193); `shared-context.js` checklist line and `WORKER_PROMPT_CONTRACT` gap; `best-answer.js` ITEMS item 6; `core/user-quote.js` `userQuoteDecision` (CHECKS `user-quote-guard`) over `core/user-words.js` `findUserWords`; `rule-source-notice.js` `ruleSourceNotice` (POST_CHECKS); `core/claude-config-dir.js`; `core/doc-lookup.js` `findDocument` returns .md files only; `core/project-memory.js` `projectMemoryLocations`, `readableProjectMemoryPath` |
| 21.188.1 | `core/execution-lifecycle.js` `ensureClaudeMemoryWarning`: no folder or MEMORY.md is created; `LEGACY_MEMORY_MD_WARNINGS` exact match → current block in the file's line endings, written over the read text only (temp + rename); `_test-claude-memory-warning.js` |
| 21.188.0 | `core/prompt-origin.js` `promptOrigin` ('typed' / 'other' / 'unknown', saved per prompt_id); `skill-check.js` skips 'other'; `best-answer.js` builds the question from items, no summary, ✓, skips an empty last answer; runner `pendingSummary` ({ pending, total, wide, most }) behind `core/project-state.js`, used by `commit-reminder.js`; `core/skill-flag.js` session record of opened skills (filled by `skill-tracker.js`, cleared at compaction) read by `memory-notice.js`; `load-memory.js` passes the cleared document skill to `getPostCompactWarning` |
| 21.187.1 | `core/completion-control.js` `isExecutionAuthorized`: PreToolUse, PostToolUse and PostToolUseFailure payloads with `agent_id` (a subagent's own call) are not parent evidence; `TOOL_EVENTS` |
| 21.187.0 | `best-answer.js` `questionFor(settings)`: the question plus a language item when `bestAnswer.language` is set; `stopStep` returns it. `core/regressing-reminder.js` removed (no caller since v21.107.0) |
| 21.186.0 | `verification-sequence.js` `backgroundNotice` through `options.onNotice`, returned as context by the Claude PostToolUse adapter; `core/memory-context.js` `collectMemorySections` leaves out unreflected text on `clear` and for the current session's own L1 (kept after `compact`); `shared-context.js` `SUBAGENT_CHECKLIST` (lines not marked parent-only), used by `core/subagent-context.js`; `home-path-notice.js` (`homePathPattern`, `addedLines`, `homePathNotice`) as a Claude PostToolUse entry; RULES When criticized and Session restart lines. Tests `_test-home-path-notice.js` (new) |
| 21.185.0 | Runner: `dropped-checks.js` (`collectRetired`, `removedChecks`, `weakenedCheck`, `contractItems`, `readApprovals`) and `checked-names.js` (`checkedNames`, `withCheckedPatterns`) (new); `store.js` `writeMap` keeps a removed passing check in `retired`; `main.js` appends `REMOVED:`/`WEAKENED:` failures and keeps the accepted baseline; `routine.js` `quarantineExpired` (`quarantineDays`, default 30). Memory: `core/cut.js` (`keepHead`, `keepTail`, `keepFirst`, `keepLast`, `marker`) used at the memory-path cuts the changelog lists; `core/memory-index-file.js` `withCarryoverNote`. State: `core/state-file.js` `readState` (ok, missing, corrupt, newer), `utils.js` `writeJson` refuses a value marked as read from a newer file, `readIndexWithStatus`. Guards: `core/guards-off.js`, skipped names in `core/dispatch.js` `runChecks` and `completion-controller.js`; `guard-experiment.js` with `core/experiment-*.js`. Tests `_test-runner-dropped-checks.js`, `_test-runner-reuse.js` split into `_test-runner-committed.js` and `_test-runner-coverage.js` (shared `testlib/runner-project.js`), `_test-cut-markers.js`, `_test-state-files.js`, `_test-guard-experiment.js`, `_test-doc-commands.js` |
| 21.184.0 | `skill-check.js` (new): `batchReminder`, `recordToolSkill`, `noteExpansion`; adapters `adapters/claude/post-tool-batch.js`, `adapters/claude/prompt-expansion.js` (new); `post-tool-use.js` `skill-check-record`; `hooks.json` PostToolBatch, UserPromptExpansion; `best-answer.js` QUESTION item 5; `guard-record.js` reads the new adapters' checks; tests `_test-skill-check.js`, `_test-hook-wiring-cost.js` W6 |
| 21.183.2 | `core/file-lock.js` `_acquireFileLock`: refusals other than EEXIST retried (lock file being deleted = changing hands, none there = ends after 250 ms), `perHolder`/`maxWaitMs`, one read per look, a takeover gets its write; `core/state-lock.js` `createStateLock` (3 s per holder, 7 s per process); tests `_test-multisession-memory.js` M17–M22, `_test-native-result-evidence.js` hang guard 60 s |
| 21.183.1 | `best-answer.js` QUESTION item 4 "ad hoc, not thought through?"; `shared-context.js` checklist defines ad hoc; `_test-rule-wording.js` W7 budget 2,825 |
| 21.183.0 | `best-answer.js` QUESTION: fourth check "ad hoc?" |
| 21.182.0 | runner `broken-reports.js` `brokenReports()`/`brokenReportsLine()` in every run summary, `--explain` and `--dry-run`; `used-report.js` problems read "<reason>: <detail>"; `store.js` `writeMap` returns the records written |
| 21.181.2 | `best-answer.js` QUESTION: "Answer each yes or no." dropped |
| 21.181.1 | `best-answer.js` QUESTION: item 1 reads "not your best?" so all three good answers are no |
| 21.181.0 | `best-answer.js` QUESTION: three yes/no checks (best, agree without checking, cutting corners), then a concise summary of the answer (fixed first when a check fails) |
| 21.180.1 | `shared-context.js` COMPRESSED_CHECKLIST: concise = a plain summary of the point; `rules-text.js` RULES: "Summarize the point:"; chat check report in plain words instead of "M of N passed" |
| 21.180.0 | `best-answer.js` QUESTION: one four-item line; `sycophancy-guard.js` removed (Stop and PreToolUse); tests use a completion-controller workflow block |
| 21.179.0 | `core/guard-fires.js` (new): fire record after each hook output; `core/dispatch.js` `collected.fired`; Claude/Codex adapters and `completion-controller.js` record what they sent (`claudeStopBlocks`, `blockedBy`); `transcript-utils.js` `lastAssistantModel`; `scripts/guard-record.js` (new) |
| 21.178.2 | `best-answer.js` QUESTION: two lines (best answer, concise); `shared-context.js` checklist defines both |
| 21.178.1 | `best-answer.js` `settingsOf`: `~/.crabshell/config.json` `bestAnswer` under the project's, key by key |
| 21.178.0 | `scripts/best-answer.js` (question, settings, per-session prompt state in `best-answer.json`); `completion-controller.js` Stop: other checks first, question once per prompt as `additionalContext`, deferred while another check blocks, other checks run once more after it |
| 21.177.3 | Docs only: `skills/verifying/SKILL.md` (routine-update paragraph, `slow` field), `references/check-cost.md`, USER-MANUAL — the slow tier runs at the release or milestone close the project's rules name, not at every commit |
| 21.177.2 | `run-record.js` `earlierRunsChoosing`/`waitForEarlierRuns` `runningOnly` for runs that cannot reuse (`main.js` `usesOthersPass`); `manifest.js` discovery copies `uses`/`heavy`/`timing`/`whenArgs` |
| 21.177.1 | `runner/overlap.js`: a run counts as heavy only while executing a check, `runStillLive` (pid start time against the run record), `declarationsOf` skips expansion without D175 fields, `rootFinder(null)` finds worktree roots from the files; `run-record.js` `waitForEarlierRuns` `confirm`; `resources.js` `gitEntryAbove`; hooks match from the files before any git or process list |
| 21.177.0 | Runner `run-record.js` (live runs in `.runs/`), `command-match.js` (shell commands as words; `programName` moved here), `resources.js` (lock files, processes, worktrees), `overlap.js` (who holds a resource, what spoils a measurement, the runner's waits); `store.js` `writeMap` merges under a short lock using `writeId`; `main.js` waits per check and reuses another run's pass; `schedule.js` `sharesResource`, timing runs alone; hooks `core/overlap-guard.js`, `core/resource-guard.js`, `core/pending-inputs.js`, `core/overlap-text.js` |
| 21.176.0 | `web-guard.js` reads the credential store's `mcpOAuth` names (token presence only) and each server's key settings to label the block message |
| 21.175.0 | `core/rules-text.js` RULES gains the Personal data line (ADDITIONAL RULES) |
| 21.174.0 | `web-guard.js` `pluginServers()`/`enabledPluginKeys()` add enabled plugins' MCP servers as Claude Code loads them, servers Claude Code does not start are left out, `searchRank()` takes an exact `searchTools` name first, `serverInToolName()` matches the same server only; runner `wide-selection.js` `wideSelection()` |
| 21.173.1 | `runner/main.js`: `--failed` runs logged with `failed: true` and left out of the runs-since-commit count |
| 21.173.0 | `runner/main.js`, `schedule.js`, `output.js` lose the stop at a new failure (`stoppedAt`, `after.stopped`/`after.skip`); `args.js` `--failed` and `select.js` `isFailing` rerun only the failed checks; a stderr line per failure and a `--failed` line after a failing run; decision code unchanged |
| 21.172.0 | `inject-rules.js` loses pressure detection and the bailout words (index write only for `rulesInjectionCount`); counter, execution-lifecycle and Codex post-compact lose the resets; `web-guard.js` `searchToolNames()` reads config `searchTools`; setup-project keeps project.md sections |
| 21.171.0 | `inject-rules.js` stop/bailout/pressure read `userAuthoredText`; removed `verify-guard.js`, `prompts/`, three meta tests, V010, V059 fileAssertions, `classify.js` shouldWarn; rules-text, Codex block, web-guard, regressing-guard and skills reworded generally; agents `model: haiku` |
| 21.170.0 | `shared-context.js` checklist: four questions before every answer; runner `startOne` records `startMs`/`endMs`/`waitedFor` in `last-run.json`, `output.js` prints an empty selection's time; select-by-use ⑩ and check-cost measure the floor, waits and the longest chain |
| 21.169.1 | select-by-use ⑩ measures the real run's total time and each chosen check's start-up, waiting and work; "First" lists processes from an operating-system log of one real run; check-cost reports the user's example run before and after |
| 21.169.0 | The `setup-rtk` skill is removed: independent benchmarks (JetBrains, Quesma) found that RTK did not lower the bill, and the skill put RTK on a PATH that Claude Code's shells did not read; the Skills Layer lists 12 operational skills |
| 21.168.0 | A check that reads a file another check writes (its `outputs`) waits for that check and is judged by what it wrote: reused when the content is what it passed with, run in the same run when it changed; `--explain` and `--dry-run` name every input that changed for each check, not only the first; select-by-use: list the kinds of thing checks use before fixing, report every reason as needed or waste, call a cause fixed only when a new measurement chooses none of its checks |
| 21.167.0 | Reports gain a `rest` line (only the part of a file outside its items, such as code that runs when the file loads); select-by-use: every check that loads a code file uses that part, a compile gate for code narrowed to functions that ran, a coverage report gets `done` only when the coverage source delivered everything |
| 21.166.2 | select-by-use: handing out a whole file only to overwrite part of it is not use, like handing it out only to copy it |
| 21.166.1 | select-by-use: an ordered list of ways is taken from the top; a later way needs the reason each earlier one cannot be done and its measured cost |
| 21.166.0 | Sycophancy guard restored: an answer that agrees with nothing checked in the turn is sent back once, and a file write right after it is blocked; web-guard lets WebSearch run as the last resort once every configured search MCP was called in the turn |
| 21.165.0 | web-guard names every configured search MCP, exa first and then tavily by default (instructions that rank them differently win); select-by-use: cases sharing one process (a cache reports what its value was built from), and reads a call tracer cannot see (constants reported as items) |
| 21.164.0 | `--explain`/`--dry-run` estimate the run's own length (`estimatedWallSeconds`: checks side by side as the runner runs them; `estimatedSeconds` stays the sum); select-by-use ⑩ measures each kind of change and reports "partial" until all are measured; fingerprints without comments, one setup file per case, `{cases}` lists kept out of `command` |
| 21.163.0 | Verifying skill: new reference `check-cost.md` (find where a long run spends its time, then start once for many cases, wait for events not the clock, run checks side by side, mark heavy work `slow`); select-by-use states one principle for values built from many inputs and drops two case paragraphs; the VERIFICATION defect line also names start-up, waiting and one-at-a-time runs; examples in general words |
| 21.162.2 | select-by-use: copies, stamps, test scratch, a selector's gate step, timing failures (docs only) |
| 21.162.1 | Commit reminder reads more shell forms: `cmd /k`, PowerShell `-Command` prefixes, `ksh`/`fish -c` |
| 21.162.0 | Session end refines only the new part (one `updateSessionL1` for the interval save and SessionEnd; 64 MB transcript 1,277 ms → 169–341 ms); lint/status/claude-to-agents plugin paths; commit reminder lists only checks not passed on current files |
| 21.161.0 | Removed the dead session-end save path (SessionEnd message, `quietStop`, memory-autosave skill, V040); saving unchanged; one rule for when checks run in regressing and ticketing |
| 21.160.0 | Instructions shorter, same meaning: per-prompt block 576 → 526 words, rules block 1,788 → 1,733, skills 16,417 → 14,193, references 10,156 → 9,241; stale project-root pointer fixed in ten skills; `itemIdentity` timeout example in milliseconds |
| 21.159.1 | Verifying skill select-by-use: fields, copies, runtime of the identity command, own selectors, measuring one change (docs only) |
| 21.159.0 | Checks rerun only when what they used changes, in any language and project (21.158.0 selected by files read, so a project that loads all its data at start still reran nearly every check for one data edit): every check gets a report file through `CRABSHELL_USED_REPORT`, and a passing run's report becomes its inputs inside `reportScope` (default: its `inputs`); no report or a broken one chooses as before; items inside one file through the project's `itemIdentity` command; a `"gate": true` entry runs the start-up validation first and checks narrowed by their reports are reused only while it passes; `{cases}` reruns only the cases whose used inputs changed; record kind `reported`, and a traced check that starts a program the tracer cannot follow but declares `inputs` is recorded as declared; runner updates keep passes (only `contract.js`, `execute.js` and the tracer source void them; record schema raised to 4 once); new reference `select-by-use.md` and one VERIFICATION rule line (a change that reruns checks it does not affect is a defect); Simple Communication rule 956 → 788 characters |
| 21.158.0 | Checks sized to the change: one `run-verify.js --changed --slow` after the release's last edit replaces the `--no-reuse` full run; a hint for hand-run declared checks and a commit-time reminder (neither blocks); several check ids per run; side by side by default (`jobs`, `minFreeMemoryMB`, `startSpacingMs`); `riskPaths`, quarantine of flaky checks, a re-check of forbidden-file failures; `--replay N` estimates past commits from the records; `changed.global` no longer lists `scripts/constants.js`/`scripts/utils.js` and a folder a check only lists counts by its names; copy detector (`copyLiteralMinChars`); tests that copied rule and message wording rewritten; the VERIFICATION rules center on one sentence and a ticket records per criterion the command, its output line and pass/fail; the "Parallel Work Check" reminder and a per-prompt parallel line restore parallel work for independent parts; shared modules split into `scripts/core/` |
| 21.157.0 | Before every answer the per-prompt checklist asks two questions — "Is this your best?" and "Is it simple and clear — only what the reader needs, nothing they must ask back about?" — and says to fix the answer before sending if either is no (before, it asked only the first, and only before handing over a result). |
| 21.156.0 | Memory notices come once per turn and let a question be answered first: the pending-save and archive-summary notices go on a turn's first prompt only (queued messages and task reports of the same turn no longer repeat them); on a non-execution turn Claude answers first and runs the save in the same response, and a save skipped that way comes back on the next turn before other work; execution requests still save first; the notices no longer depend on the injection frequency and survive the hook's error fallback (`core/memory-notice.js`). |
| 21.155.0 | CLAUDE.md follows the installed rules: its managed block is compared at every Claude session start and on every execution prompt and rewritten only when it differs (since 21.107.0 it was rewritten only on a session's first execution prompt, so updates could leave old rules in place); session start replaces only an existing marked block and creates nothing; the new text applies from the next session (Claude Code reads CLAUDE.md before session-start hooks run); a plugin's own source checkout is not rewritten by an installed copy at another path, and this repository's CLAUDE.md must match the source RULES (`_test-rules-and-injection.js` R10/R11). |
| 21.154.0 | Hooks know the turn (Claude `prompt_id`, Codex `turn_id`): the per-turn rule block is added once per turn even when messages queue up; text the user did not write (another session's message, task reports, pasted text next to the user's own words) issues no instructions and cannot authorize work; after a request, a later question or reprimand ends the turn without a "continue"; the ticket-update reminder uses only this session's edits and the unfinished tickets in the ticket INDEX. |
| 21.153.0 | Checks run only when what they read changed. Nothing blocks a commit, writing a Final Verification runs nothing, and comparing a changed test with HEAD is opt-in (`--fail-before`). The runner (now a launcher and modules) reruns a check only when its fingerprint — entry run fields, program, decision code (comment lines excluded), platform, input contents — is not among its passes; inputs are traced (Node), declared (`inputs`) or unknown (whole project, that check only); `--changed` runs the last failure first, then new, then quickest, stops at a new failure, retries a check that fails on inputs it passed with (`Flaky:`), runs `slow` checks only with `--slow` or at release, and `--explain` prints why each check would run. Hooks know shell calls and file writes by their shape, count only manifest-declared commands (`wrappers`, environment prefixes), answer a hand rerun of a passed check from its record (`CRABSHELL_RERUN=1` runs it anyway), hint when an entry needs `inputs`/`slow`/`outputs`, share the runner's project view (git-ignored folders skipped: a 20,000-file folder cost each hook call a second, now under 2 ms) and stay fail-open without the runner's modules. Each session start keeps a project's runner copy current. Plans carry five design lines before their first ticket, and post-build verification is one check run after the last edit. RULES are shorter (2,080 → 1,792 words) with Skills and Code lines; the per-prompt checklist asks "Is this your best?". After updating, every non-slow check runs once; a package.json `test` check moves to manifest `tools`. |
| 21.152.0 | Rules: **Memory** (WORKING RULES, after Temporary files) — anything Claude writes or runs has a memory budget before it runs: the peak from the largest input it will get (batch × length × bytes, weights, optimizer and cache state), allocations kept inside it (nothing that grows with step or iteration count, one reused buffer instead of a new allocation per step, a hard cap on shared hardware or when GPU memory is system memory); read how a function allocates before moving it to another device or a larger input; long runs log their peak and stop above the budget; a memory shortage is traced in the kernel log and the process list before a cause is named. Not added to the per-prompt checklist. `_test-rule-wording.js` W34 checks the line word for word. |
| 21.151.0 | Rules: **Rows and columns** (WORKING RULES) — anything a person sees (text, tables, lists, code blocks, screens, images) keeps rows and columns: items of one kind share the same start edge, width, height and spacing, checked on the rendered result by measuring, fixed with fixed widths or one shared grid, never by deleting content; **Commits** (ADDITIONAL RULES, after the git rule) — when finished, verified changes are still uncommitted, ask the user to commit them and say in one line what the commit would contain. Not added to the per-prompt checklist. `_test-rule-wording.js` W32 and W33 check both lines word for word. |
| 21.150.0 | Check runner: a mark left by a failed HEAD comparison (fail-before) is cleared only by a `--changed` run that compares again, not by an explicit-id or guard run; new assertion `stdoutMatches` and discovery field `fileAssertions`; V013 removed — its named-output checks now sit on the 11 cross-runtime tests themselves, so changing one test runs only that test |
| 21.149.0 | Check runner: the dry-run estimate includes the HEAD comparison runs of changed tests; a timed-out check keeps its previous recorded duration; a run with a failing check still refreshes the records of the checks that passed, and a failed check is selected again by the next `--changed` ("failed in the last run") until it passes |
| 21.148.0 | The Final Verification guard no longer runs a changed-file check it cannot finish in its 60 s limit (estimate over 40 s, e.g. every check after an uncommitted runner change); it allows the write and leaves the check to the commit gate. Subagent context cap 6,000 → 9,500 characters, so an active regressing task scope no longer cuts off the end of the checklist |
| 21.147.0 | Fewer repeated checks: runs made by the guard (and runs with nothing selected) no longer overwrite `last-run.json`; a changed manifest selects only the entries changed since the load map was written; new entry field `coveredBy` skips a check whose test another selected check already runs, when that check passes (V005 and the Claude install test are covered by V015, the 11 cross-runtime tests by V013). Rules: "Waiting is not work" — while delegated work runs, do the confirmed steps that do not need its result instead of status-only replies; a repeated correction reopens the earlier fix and fixes the type |
| 21.146.0 | Less checking waste: `run-verify.js` reuses a pass whose inputs (recorded files, test, runner, manifest entry, Node version) are unchanged, prints a short summary with failures and writes the full results to `last-run.json` (`--json` or `CRABSHELL_VERIFY_JSON=1` for the old stdout), records durations, and `--dry-run` shows why each check was chosen; rules add a small-change path (no discussion or ticket for a few lines with no hook/guard/gate behavior) and check once after the last edit |
| 21.145.0 | Rules: Anti-Deception adds one sentence — for each claim the answer depends on, look for the evidence that would prove it wrong before the answer goes out, not only the evidence that fits it. Taken from the `/crash-out` skill in Jakeschincariol/claude-illegal-codes |
| 21.144.0 | Structure for the reader: new `structuring` skill; `plan-entry.discussionHasReaderStructure` gates new discussion tickets (docs-guard, codex-docs); `## Reader Check` joins the log-guard result sections |
| 21.143.0 | Verification: a new, renamed or pulled test file (a check with no load-map record yet) runs by itself instead of making `--changed` run everything; a deleted test selects nothing; a deleted source still selects the tests that read it |
| 21.142.0 | Verification: a changed test that reads changed source must also fail on HEAD (fail-before: it runs on a temporary HEAD copy after its HEAD version passes there; `FAIL_BEFORE:<id>` is FAIL when it passes on HEAD too; hash-bound exemptions in `fail-before-exempt.json`; `--no-fail-before`, which verify-guard uses). `--changed` with nothing changed runs only the always-run checks, and a passing `--changed` run refreshes the load map for the checks it ran, so a commit verified with `--changed` no longer makes the next run full |
| 21.141.0 | Rules: a Depth principle (right after Take Pride) — when a task calls for expertise, use the methods and tools a top practitioner would use, starting from the rawest material; changing vocabulary is not changing method. VERIFICATION adds: your own reading of your work is not verification; the evidence is a tool result or a check outside your judgment. Both from felixrieseberg.com "How to be more ambitious". `_test-rule-wording.js` W22, W23. |
| 21.140.0 | Commit gate: a check started in the background no longer blocks it forever. Claude never reports a background task's end to a hook, so its launch left a pending record and `currentCheck` ignored every later result; now a background launch is dropped (it still never counts as a pass), a newer result of the same check drops older pending runs, and the block reason says to run the check in the foreground. `_test-session-isolation.js` S7 (reason), S7b, S7c. |
| 21.139.0 | Verification checks the diff only: the rules and the per-prompt checklist say routine updates run only the checks the changed files touch (`run-verify.js --changed`), the full suite runs only when the user asks, and a full run Claude thinks is needed (including a selector fallback to every check) is asked about first. The commit gate names the changed-file check first and accepts `run-verify.js --changed` even when the manifest declares no `tools.changed`; verify-guard runs `--changed`; the verifying skill drops "Run the full set before a release". This repo no longer lists the plugin manifests in `changed.global`, so a version bump adds only the version check (V009) instead of running all 97. `_test-rule-wording.js` W20–W21, `_test-gate-loosening.js` F3, H4–H5. |
| 21.138.0 | Rule: **Take Pride** principle after Common Sense — do every piece of work at a quality Claude would be proud to put its name on; before handing it over, ask whether it is proud of it, and if not, improve it first. Not added to the per-prompt checklist (the user asked for a rule clause only). `_test-rule-wording.js` W19 checks the clause word for word. |
| 21.137.0 | Rule: **Temporary files** — a file or folder made only for a test or a one-off step is deleted once that step is finished, without asking, and safely: only paths Claude created, by exact path, never by wildcard, a folder recursively only if Claude created it; anything that existed before or that Claude is not sure it made stays and is reported. Human Oversight and the per-prompt checklist exempt these files from confirm-before-delete, so the two instructions no longer contradict. `_test-rule-wording.js` W18; W13 now removes its own temp folder. |
| 21.136.0 | Rule: **Common Sense** principle after Be Logical — picture the user using or reading the result and ask whether anything would look weird, before doing the work and before handing it over; a weird result is fixed first, never explained away, and no rule excuses it; every verification asks the same question (a weird result fails even when every check passes); a per-prompt line says it; Simple Communication cut from 1,567 to 1,128 characters with every rule kept |
| 21.135.0 | Plan in the discussion: D gets a `## Plan` (approach, files and functions, order, rejected alternatives, risks, user confirmation) settled before tickets; tickets carry `## Implementation Details` and compare the result with the discussion in `## Intent Fidelity`; a new discussion ticket without a plan or details is blocked (docs-guard, codex-docs), verified needs Intent Fidelity (log-guard); regressing and verifying compare results with the discussion; "record after doing" wording removed, a per-prompt line names the discussing and ticketing skills; commit gate accepts `cd <dir> &&`, `> file`/`2>&1`, `rtk`, pnpm/yarn/`bun run test` and the manifest runner |
| 21.134.0 | Rule: git is the record of changes — set up git (install or `git init`) after confirming when it is missing; check `git status`/`git diff`; before saying what changed, when or why, find and cite the commit that changed that text (`git log -S`, `git log -p`, `git blame`); files git does not track get a `.bak` |
| 21.133.0 | Memory saves are mandatory again: the pending-memory and archive notices tell Claude to run `memory-delta` / `memory-rotate` now on every turn (v21.123.0 had made them optional and the logbook stopped getting entries); summarizers run in the background; a large backlog is split into `parts` (≤ 1,500 lines, ≤ 150,000 bytes each); 20KB threshold unchanged |
| 21.132.0 | Skills fit the compaction re-attach budget (regressing/ticketing/verifying bodies ≤ 16,000 bytes, long parts in `references/`); docs-guard names the update call; hand saves go through `append-memory.js`; SessionStart memory marked as data, dropped parts named, knowledge listed, snippets skip loaded entries; rule wording from I091; automatic skills hidden, dead pressure bookkeeping and five duplicate commands removed |
| 21.131.0 | One INDEX row reader (`core/index-rows.js`) shared by log-guard, the ticket reminder, lint, migration and compaction — checks that were off on wikilink rows now work; log-guard checks ticket result sections (done: Execution Results; verified: all), work-log length rule and the never-run previous-cycle check removed; document skill calls move a regressing workflow only when they name it; `migrate-obsidian`/`lint-obsidian` run only when executed |
| 21.130.0 | Documents are D (the discussion carries the plan) → T: tickets `D###_T###` under a discussion (P###_T### kept), one ticket-ID definition for every guard and the Codex tool, regressing cycles plan in the discussion log, no new P/H documents; retired guards and their tests deleted (97 → 89 checks); review fixes for phase ownership, missing parents and worker scope |
| 21.129.0 | `--changed` ignores files whose time moved but content did not (the load map stores content hashes; a revert or checkout no longer runs everything); installed contents documented (tests ship with the `./` source, about 38% of tracked bytes) |
| 21.128.0 | `--changed` stays selective while a session runs: git-ignored files (runtime state) no longer make the load map stale — manifest, runner and tests still checked (a `scripts/codex-docs.js` change: 26 of 97 checks, 96 s vs about 193 s full); `isRegressingStale` is the one staleness decision; `*.bak` ignored |
| 21.127.0 | Commit gate says what to declare when a manifest has only single entries; rules gain one advisor line and banter/length/list wording that matches common brevity rules; per-prompt context 1,021 characters shorter (the project description loads at SessionStart, not every prompt); one definition per shared value: `DOC_TYPES` table, duration constants, `core/skill-flag.js`, `tryWithMemoryIndex`/`tryWithMemoryRotation` for every hand-written lock, JSON through `readJsonOrDefault`/`writeJson` |
| 21.126.0 | Verification runs what changed: the manifest discovers every `scripts/_test-*.js` (22 → all 77 tests in the declared checks), `run-verify.js --changed` runs only the checks the changed files touch (a load map from a child-process-aware tracer; falls back to everything when it cannot know), the commit gate is unlocked only by the project's own check commands, and the declared checks pass on a fresh clone |
| 21.125.0 | Guards block only real risks: path guard blocks writes into another project's `.crabshell` (reads get a notice; mentions, temp folders, unknown variables allowed), doc-watchdog counts only in-project edits, web-guard counts only this project's search servers; Claude hooks run one process per event (Edit 10→2, Bash 6→2, Read 3→1) with per-guard fail-open; Claude compaction hooks removed (effects run at SessionStart compact) |
| 21.124.0 | Concurrent sessions: per-session L1 position, save counter, delta watermark, completion entry and skill flag; owner-token locks with one-at-a-time takeover; tree-scoped commit gate (prose/style/image edits exempt, advice when no check is configured, background launches not passing); SessionStart memory within a 9,500-character budget; L1 first-line loss fixed. |
| 21.123.0 | Native failure/Interrupt evidence, bound Codex transcript results, ordered check state, prepared delta finalization and bounded recovery. |
| 21.122.0 | Declared-check evidence, captured host result handling, edit invalidation with one scan per result, shared project-description resolution, and portable Codex document launchers. |
| 21.121.0 | feat: D116 — pipeline wiring probe (`check-pipeline-wiring.js`) validates a parent-approved hook/trigger/agent contract against the source and fails on unclassified hops; optional `arch-explorer` map is documentation only. |
| 21.120.0 | feat: closing-verdict rule — per-item done/in-progress/not-started state closes long output, matching CLI end-first reading. |
| 21.119.0 | feat: term-discipline decision rule and banter-directive restore in the injected Simple Communication rule and per-turn checklist. |
| 21.118.0 | feat: spoken-register clause in the injected Simple Communication rule and per-turn checklist — style persists via injection, not session promises. |
| 21.117.0 | feat: D115 — verification method injected every turn (match method to claim / assert what survives the release / classify a failure before editing), closing the gap for turns that never load the verifying skill. Pure-directive form; mutation-sensitivity left to the skill's high-risk path. |
| 21.116.0 | feat: D114/I086 — verifying skill teaches contract-based verification instead of copied expected values; claim-type gate, value-stability gate, failing-entry classification, discovery over enumeration. Deciding axis established as "was a value copied", not runtime-vs-static. |
| 21.115.1 | fix: P/O/G rule drops the invented document destination — the chat report is `"M of N passed"` + failures and the table is simply not printed. |
| 21.115.0 | feat: I085 response-format replacement — injected `RULES` Simple Communication becomes a four-slot response contract with a keep-vs-cut list and an accuracy-over-brevity precedence clause; the P/O/G table moves from chat to the D/P/T/I/H document (chat keeps `"M of N passed"` + failures); failure reporting narrows to blocked tasks. COMPRESSED_CHECKLIST synced. No new guard hook — counting belongs in a post-hoc checker, not a runtime block (v21.113.0 precedent). |
| 21.114.0 | feat: I084 web-guard — PreToolUse guard on WebFetch/WebSearch (WebFetch blocked with raw-fetch redirect; WebSearch conditionally blocked only when a search MCP exists, else warn-through); investigating skill Work Agent 1 re-anchored to raw-source ladder (search MCP → snippets-as-pointers, trafilatura → r.jina.ai → curl). |
| 21.113.2 | fix: H022 — "do it" classification; memory-index unlocked-writer race (init setup/migration now lock-guarded); writeJson per-pid temp + rename retry. |
| 21.113.1 | feat: Simple Communication style pinned in RULES (plain unpacking, 비유 금지, community banter). |
| 21.113.0 | feat: D113 harness diet phase 2 — injection compression (~55% per turn, ~63% RULES), pressure model-exposure + behavioral guards (pressure/sycophancy/scope) retired from wiring, 3-field response ending removed, Codex delegation execution-turn-only, investigating fan-out risk-based. |
| 21.112.0 | feat: D113 harness diet phase 1 — PreCompact bounded (I083 defect fix), doc token figures corrected to measured values, light-workflow retired (hotfix = single one-pass record; worklog read-side kept for in-flight W docs). |
| 21.111.1 | feat: humor clause `(e) write with a sense of humor` added to the `RULES` Simple Communication principle in `inject-rules.js`; injected on both hosts. |
| 21.111.0 | feat: Claude-host-only `## Codex Delegation` guidance block (`CODEX_DELEGATION`) appended after the shared first-turn context in `inject-rules.js`; Codex adapter path excluded by host gate; parity test updated. |
| 21.110.2 | fix: add a Promise fail-open boundary to every Codex hook launcher; enforce it in the native hook contract and directly regress missing-module and rejected-adapter failures on Windows. |
| 21.110.1 | fix: restore `봉인해제` / `UNLEASH` before the v21.107.0 intent mutation gate; lock and persist a complete zeroed pressure reset without weakening read-only ordinary questions; add real shared-`main()` regression coverage. |
| 21.110.0 | feat: goal-driven regressing continuation — regressing/discussing skills print a `/goal` handoff and require measurable Convergence Criteria (Claude Code 2.1.139+, Codex CLI 0.128.0+); v21.107.0 Stop-consolidation audit (all other wiring preserved, bounded continuation verified live); Hook Flow docs sync. |
| 21.109.0 | feat: non-git file backup rule — overwrite a single `<file>.bak` right before modifying; one backup per file, never accumulate (injected RULES + CLAUDE.md + AGENTS.md regeneration). |
| 21.108.0 | feat: restore one shared mandatory intent/understanding/explanation response ending through both native prompt hooks; preserve natural response bodies, the internal task contract, all nine Codex events, and all Claude-specific lifecycle behavior. |
| 21.107.0 | feat: shared native Claude/Codex lifecycle semantics, nine-event Codex hooks, preserved Claude behavior, parent-evidence completion control, alternating-host memory/workflow recovery, portable mutation verifier, Windows/Linux clean-profile matrix, and seven-state live doctor. |
| 21.106.1 | docs: remove stale pre-Cycle-3 fixed-WA/verifier/count descriptions from current architecture sections and align the Claude/Codex hook boundary with v21.106.0 runtime behavior. |
| 21.106.0 | feat: D110 Cycle 3 — portable schema-v2 verification contracts and mutation failures; fixed-count/parent-write orchestration removal; 19-file verifier/count/role retirement after disabled baseline; memory and safety boundaries preserved. |
| 21.105.0 | feat: D110 Cycle 2 — parent-owned orchestration contract/defaults, five-stage light workflow, natural reporting, retired presentation audit, and live Codex A/B corpus with reference perturbation and false-done rejection. |
| 21.104.0 | feat: D110 Cycle 1 — Codex-native marketplace/install cache, explicit Codex-only PreToolUse adapter, shared path-policy core, live doctor/status, installed memory wrappers, and portable clean-profile behavioral regressions. |
| 21.103.0 | fix: W028 — `classifyAgent` description-only (prompt keywords caused WA→RA misclassification; false single-WA Stop block); remove light-workflow single-WA Stop block (rule absent from SKILL.md). Both defects v21.52.0 b4d3933. |
| 21.102.0 | feat: I079 R1 — replace 7-field response skeleton with 3-field caveman-terse version (`SKELETON_3FIELD`); removed 4 self-check fields; renamed [쉬운 설명]→[설명]; sync test files + behavior-verifier-prompt.md + manifest. User-approved. |
| 21.101.0 | fix: I078 Tier-1 source cleanup — restore dead "Unreflected from Last Session" SessionStart section (`load-memory.js` `entry.text`); `verification-sequence.js` now keeps a FAILED test from clearing the git-commit gate; fix `search-docs`/`lint`/`memory-autosave` SKILL doc drift; convert 5 redundant memory/status slash-commands to skill-delegating stubs (drop hardcoded cache path). Tests 52/52 files PASS. |
| 21.100.0 | feat: disable behavior-verifier (감시자) — removed Stop hook entry from hooks.json so the verifier sub-agent is never dispatched (Opus 4.8 model-upgrade audit: recorded verdicts caught only format-marker absences, zero substantive failures; it ran an Opus background agent per turn). Consumer code/script/prompt retained dormant; SKELETON_7FIELD format injection + all other guards unchanged. |
| 21.99.6 | fix: remove Edit→Grep cycle gate from verification-sequence — Gate 1 removed (incomplete detection, deadlock-prone); kept Gate 2 (commit without test); tests 30/30 PASS. |
| 21.99.5 | fix: restore UNDERSTANDING-FIRST gap definition — UNDERSTANDING-FIRST section + SKELETON_7FIELD [이해] field + CLAUDE.md + verifier prompt content rule; `Understanding = gap closed` definition restored from v21.9.0. |
| 21.99.4 | fix: I077/H018 behavior-verifier self-dispatch loop guard — narrow verifier-meta early-exit before pending state write; ordinary task notifications preserved; `_test-trigger-model.js` cases 8-10; full regression 52/52 + manifest 35/35 PASS. |
| 21.99.3 | fix: I076/W026 latest release risk cleanup — direct `node` hook launcher for all 26 hooks; hardened `find-node.sh` fallback; marketplace version sync; manifest shell-portability + stale-marker fixes; regression tests aligned with current 7-field verifier and D108 cleanup. |
| 21.99.2 | fix: 7-field skeleton 가독성 (H016 빈 줄 + 압축 지시, H017 [의도]/[이해]/[쉬운 설명] 하단 재배치). 사용자 transparency 회복. cycle1 inject test 6/6 PASS. |
| 21.99.1 | fix: D109 cycle 2 — `run-verify.js` `parseArgs()` `startsWith('-')` closes argv[2] single-dash flag capture bug; `verify-classify.js` assertion-fail regex extended with V012 (`^FAIL:\|\nFAIL:`) + V022 (`Command failed:.*\.exe.*_test-[\w.-]+\.js`); `unknown` ratio 40%→0%; manifest AC-6 `v==='21.99.1'`. |
| 21.99.0 | feat: D109 cycle 1 — failure classification renderer (`verify-classify.js`, grouped `run-verify.js` output, `[<failureClass>]` prefix in `verify-guard.js`, 15-case / 31-assertion unit test, 6 manifest entries). fix: runner `parseArgs()` + `RUNNER_RECURSION` nested full-manifest guard; AC-6 manifest sync to current version. |
| 21.98.1 | fix: H015 — Korean idle echo regex extension in `scripts/behavior-verifier.js` (`hasVerifierEcho` matches Korean dispatch echoes); `SKELETON_7FIELD` in `scripts/inject-rules.js` prepended with bottom-placement instruction. Closes infinite verifier-dispatch loop on Korean sessions and resolves skeleton/answer visual collision. |
| 21.98.0 | feat: W024 — `[완결 충동]` 7th skeleton field; `SKELETON_6FIELD`→`SKELETON_7FIELD` in inject-rules.js; `COMPRESSED_CHECKLIST` item 11 appended; verifier prompt §0.5 marker table + content-rule + pseudocode 6→7. |
| 21.97.0 | feat: Codex knowledge skill and K-page generation via `scripts/codex-docs.js knowledge`. |
| 21.96.2 | fix: H014 — `EMERGENCY_STOP_CONTEXT` Step 4 rewritten from "ask the user what went wrong" to "state the inferred gap declaratively." Removes deflection that compounded frustration the diagnostic reset was meant to defuse. |
| 21.96.1 | fix: H013 — verifier rubric path absolutized in `scripts/inject-rules.js:911` so dispatch resolves against the plugin install dir instead of `CLAUDE_PROJECT_DIR`. |
| 21.96.0 | fix: behavior-verifier workflow-active idle echo loop by skipping verifier/monitor wait echoes before pending-state write. |
| 21.95.0 | feat: Codex investigating skill and I-document generation via `scripts/codex-docs.js investigation` / `investigating`. |
| 21.94.0 | feat: `/crabshell:install-codex` manual bridge command and `scripts/install-codex.js` for linking a Claude-installed checkout into Codex marketplace and skill locations. |
| 21.60.0 | feat: role-collapse-guard.js (Orchestrator source-write block), deferral-guard.js (warn-only trailing question detection); fix: context-length "세션" + stoppage patterns, narrowed English session patterns; fix: memory-delta SKILL.md "foreground" → "wait for completion" |
| 21.59.0 | feat: Discussion Edit guard during regressing (docs-guard.js), context-length deferral detection (sycophancy-guard.js Step 0), discussing SKILL.md Rule 1 conditional, regressing SKILL.md pre-partitioning warning in Step 2.5 |
| 21.58.0 | feat: Pressure system redesign — L2 blocks 6 tools, L3 full lockdown (all tools including TaskCreate); block messages with user feedback solicitation; fix: counter.js TaskCreate reset gated, hooks.json matcher `.*`, verify-guard timeout 30s→60s |
| 21.57.0 | feat: anti-retreat pressure rules — PRESSURE_L1 blocks "I don't know" without tool use; PRESSURE_L2 blocks "검증 불가능" without searching, mandates sub-agent spot-checking |
| 21.56.0 | feat: oscillation enforcement — sycophancy-guard block on first direction change (pressure-independent), 3 precision REVERSAL_PATTERNS, PRESSURE_L1 prior-response review mandate |
| 21.55.0 | feat: regressing-loop-guard.js Stop hook phase-specific context via buildRegressingReminder(); fix: counter.js WA tracking 'TaskCreate'→'Agent' |
| 21.39.0 | test: 32 new tests — _test-extract-delta (15), _test-append-memory (7), _test-memory-rotation (10) |
| 21.38.0 | feat: path-guard skill-active.json block; calm-framing in inject-rules + sycophancy-guard; counter.js lock early return + ensureDir |
| 21.37.0 | fix: docs-guard.js INDEX.md early return (bypasses skill-active TTL check) |
| 21.36.0 | feat: RA Deletion Check — mandatory git diff before verification; Evidence Gate 5→6 checkbox |
| 21.35.0 | fix: docs-guard.js INDEX.md exclusion from investigation Constraints check |
| 21.34.0 | feat: delta-summarizer background non-blocking; markDeltaProcessing() + mark-processing CLI; deltaProcessing flag |
| 21.33.0 | fix: node.exe pattern for Windows full path with quotes in verification-sequence + sycophancy-guard |
| 21.32.0 | feat: pressure-sycophancy integration — graduated strictness L0-L3, pressureHint(), PRESSURE_L1/L2/L3 behavioral rules, profanity patterns in NEGATIVE_PATTERNS, quote stripping, 20-test suite |
| 21.31.0 | feat: docs-guard Constraints enforcement for I documents, 13 tests |
| 21.30.0 | feat: Phase 9 Evidence Gate harmonized (5-checkbox), Parameter Recommendation (Phase 0.7), 12-Phase workflow |
| 21.29.0 | feat: light-workflow philosophy port — PROHIBITED PATTERNS, L1-L4, Evidence Gate, Constraint Presentation, Devil's Advocate, Coherence Check |
| 21.28.0 | feat: light-workflow SKILL.md modernization — Workflow Selection, 9-section W template, Escalation Protocol, CLAUDE.md rules |
| 21.27.0 | fix: ARCHITECTURE.md stale DELTA comment; D065 concluded, P093 done |
| 21.26.0 | revert: restore foreground DELTA detection in inject-rules.js (DELTA_INSTRUCTION, checkDeltaPending, hasPendingDelta); remove delta-background.js PostToolUse hook (claude -p loads 34K+ token context causing Haiku to follow skill instructions; --bare breaks OAuth auth) |
| 21.25.0 | fix: delta-background.js direct API → claude -p subprocess (fixes broken Haiku summarization under subscription auth); hooks.json async→asyncRewake (ghost response prevention); 17 hooks CRABSHELL_BACKGROUND guard (plugin pollution prevention); 4 new delta-background tests (14 total) |
| 21.24.0 | feat: proactive constraint presentation in investigating/discussing skills (project + inferred); feat: worklog (W) document system for light-workflow tracing; docs: D/P/T/I/W 5-document system |
| 21.23.0 | feat: async background delta processing via delta-background.js (Haiku API + raw fallback); task constraint confirmation in investigating/discussing skills; remove CRABSHELL_DELTA foreground trigger from inject-rules.js; delta no longer consumes model turns |
| 21.22.0 | refactor: inject-rules.js readProjectConcept() from shared-context.js; RULES Korean descriptive text translated to English |
| 21.21.0 | feat: PreCompact/PostCompact/SubagentStart hooks (12 guard hooks total); shared-context.js cross-hook utilities; project.md constraints injection; async:true on skill-tracker + doc-watchdog record |
| 21.20.0 | feat: Type B/C behavioral rewrites (HHH, Anti-Deception, Understanding-First, Contradiction Detection, Problem-Solving); VIOLATIONS removed; SCOPE DEFINITIONS consolidated; CHECKLIST synced |
| 21.19.0 | feat: CLAUDE.md metacognitive→behavioral rule rewrite (R4 Scope Preservation, R26 Prohibited Patterns); scope-guard.js Stop hook; getLastUserMessage(); 20-test suite; I040 6-agent research |
| 21.18.0 | feat: doc-watchdog.js FSM — record/gate/stop modes for document-update omission prevention; 12-test suite; DOC_WATCHDOG_FILE/THRESHOLD constants; 3 new hook registrations |
| 21.17.0 | feat: /status healthcheck skill; fix: marketplace.json version drift |
| 21.16.0 | fix: verify-guard hybrid approach (new file creation skips); feat: _test-verify-guard.js 7-test suite |
| 21.15.0 | fix: regressing/investigating SKILL.md Parameter Recommendation content (missing from v21.14.0) |
| 21.14.0 | feat: Parameter Recommendation step added to regressing + investigating skills |
| 21.13.0 | feat: regressing/planning/ticketing SKILL.md Phase-based multi-agent rewrite; Loop structure; Machine Verification priority; 11 anti-patterns |
| 21.12.0 | checkTicketStatuses() — ticket status reminder for active regressing, injects warning for todo/in-progress tickets, 114-test suite (was 110) |
| 21.11.0 | log-guard.js validatePendingSections() — blocks ticket terminal transitions when result sections contain "(pending)", 77-test suite (was 67) |
| 21.10.0 | L1 session file pruning (>30 days), refineRawSync offset mode (O(n^2)→O(n)), session-aware L1 reuse in check(), final() offset/mtime clearing, prune→delta ordering, local-time date parsing fix, 102-test suite (10 integration) |
| 21.9.0 | RULES constant compressed 14,153→5,392 chars (62%), COMPRESSED_CHECKLIST 1,375→703 chars (49%), information architecture restructured for density |
| 21.8.0 | path-guard.js shell variable resolution (fail-closed for unknown vars targeting .crabshell/), _test-path-guard.js 111-test suite (subprocess+unit), marketplace.json+plugin.json description sync, run-hook.cmd cleanup |
| 21.7.0 | counter.js conditional exports (require.main guard), _test-counter.js 67-test suite (unit+subprocess+edge), acquireIndexLock for memory-index.json writes, INDEX_LOCK_FILE constant, pressure reset fix |
| 21.6.0 | .gitattributes LF enforcement, inject-rules.js 12 new exports, _test-inject-rules.js behavioral tests |
| 21.5.0 | Pressure detection fixes: exclusion strip architecture, narrowed `왜 이렇게`, 8 diagnostic exclusions, widened `break(ing|s)`, SessionStart decay to L1, self-directed PRESSURE_L1/L2/L3, exports for testing, 66-test suite |
| 21.4.0 | log-guard.js dual-trigger D/P/T log enforcement (terminal status + cycle log), guard count 7→8, hooks.json position 4/8 |
| 21.3.0 | /verifying manifest populated with v21 entries (V001-V004), guard consolidation analysis (keep 4, safety > count), Stop hook text block gap documented |
| 21.2.0 | L1-L4 observation resolution hierarchy (VERIFICATION-FIRST) + verifying SKILL.md manifest schema expansion (level, steps[], observation fields) |
| 21.1.0 | Verification claim detection (sycophancy-guard 4-tier classification) + pressure L3 expansion (all 6 tools blocked, expertise framing) |
| 21.0.0 | verification-sequence guard — source edit→test→commit enforcement, edit-grep cycle detection, transcript-utils.js shared utilities, hooks.json order optimization |
| 20.7.0 | sycophancy-guard dual-layer — removed 100-char exemption, added PreToolUse mid-turn transcript parsing |
| 20.6.0 | memory.md → logbook.md rename (docs, skills, commands), memory-delta SKILL.md Step 4 append-memory.js CLI |
| 20.5.0 | Counter file separation (counter.json), extract-delta.js mark-appended CLI, memory-delta SKILL.md Bash CLI steps |
| 20.4.0 | Sycophancy-guard evidence type split (behavioral vs structural), inject-rules.js positional optimization (COMPRESSED_CHECKLIST first, verify items #1/#2, verification reminder) |
| 20.3.0 | Enforcement guards — path-guard Edit block on logbook.md, verify-guard behavioral AC requirement, sycophancy-guard "맞다." + English "Correct."/"Right." patterns |
| 20.2.0 | Delta foreground conversion — remove background delta-processor agent, TZ_OFFSET auto-injection in inject-rules.js, foreground-only memory-delta SKILL.md |
| 20.1.0 | D/P/T/I documents consolidated under .crabshell/ — all guards, skills, and paths updated; init.js auto-creates directories |
| 19.49.0 | Per-prompt project concept anchor; extract 11 agent orchestration rules to .claude/rules/agent-orchestration.md; reduce emphasis markers 19→5 |
| 19.48.0 | Lossless compression of RULES + COMPRESSED_CHECKLIST — 8 edits preserving all rule semantics (CLAUDE.md 169→161 lines) |
| 19.47.0 | PROBLEM-SOLVING PRINCIPLES — Constraint Reporter + Cross-Domain Translation; SCOPE DEFINITIONS failure-context reframes |
| 19.46.0 | Fix: replace Bash write/delete with Node.js fs in all SKILL.md files |
| 19.45.0 | Feat: sycophancy-guard context-aware detection with position-based evidence, zone stripping, 2-pass detection |
| 19.44.0 | Fix: path-guard regex handles spaces in quoted paths — two-phase extraction method |
| 19.43.0 | Fix: remove ensureGlobalHooks() — was auto-registering duplicate hooks in global settings.json |
| 19.42.0 | Feat: lessons skill enforces actionable rule format — Problem/Rule/Example template |
| 19.41.0 | Fix: replace Bash rm with Node fs.unlinkSync in clear-memory/delta-processor to avoid permission prompts |
| 19.40.0 | Chore: remove orphaned verifying-called.json flag code from skill-tracker, load-memory, constants |
| 19.39.0 | Feat: verify-guard deterministic execution; P/O/G Type column (behavioral/structural) with Evidence Gate; IA Source Mapping Table |
| 19.38.0 | Fix: HOOK_DATA fallback for path-guard.js and regressing-guard.js; sync-rules-to-claude.js duplicate MARKER_START |
| 19.37.0 | Feat: search-memory CLI enhancements — --regex, --context=N, --limit=N; L1 structured output |
| 19.36.0 | Fix: sycophancy-guard.js HOOK_DATA fallback for hook-runner.js invocation path |
| 19.35.0 | Feat: delta-processor background agent — non-blocking delta processing; DELTA_PROCESSING_LOCK + DELTA_LOCK_STALE_MS constants |
| 19.34.0 | Feat: verify-guard PreToolUse hook — block Final Verification writes without /verifying run; skill-tracker extension |
| 19.33.0 | Feat: docs-guard PreToolUse hook + skill-tracker PostToolUse hook — TTL-based skill flag (5min expiry) |
| 19.32.0 | Feat: RA pairing enforcement (WA N = RA N), concrete coherence verification methods, overcorrection SCOPE DEFINITIONS |
| 19.31.0 | Feat: path-guard PreToolUse hook — block Read/Grep/Glob/Bash targeting wrong .claude/memory/ path |
| 19.30.0 | Feat: P/O/G unification, R→I stale refs fix, stop_hook_active guard, RA Independence Protocol |
| 19.29.0 | Feat: Stop hook sycophancy guard — detect agreement-without-verification patterns |
| 19.28.0 | Feat: ticket execution ordering guide; final coherence verification for regressing |
| 19.27.0 | Feat: COMPRESSED_CHECKLIST coherence; regressing 4-factor evaluation (correctness/completeness/coherence/improvement) |
| 19.26.0 | Feat: regressing execution quality — result improvement cycles, multi-WA perspective diversity, anti-sycophancy framing |
| 19.25.0 | Feat: regressing 1:N Plan:Ticket — ticketIds array; execution/feedback phases display all ticket IDs |
| 19.24.0 | SCOPE DEFINITIONS framing + COMPRESSED_CHECKLIST (~300 token per-prompt injection) + regressing-guard PreToolUse hook + skill Scope Notes |
| 19.23.0 | Regressing phase tracker — hook-based auto-enforcement of Skill tool usage, regressing-state.js, regressing-guard.js |
| 19.22.0 | Feat: Verification tool check procedure in regressing/ticketing/light-workflow — /verifying invoked as procedural step, not rule |
| 19.21.0 | Feat: Verifying skill — create/run project-specific verification tools; inline verification definitions replaced with VERIFICATION-FIRST reference |
| 19.20.0 | Feat: RA Independence Protocol + Planning E/A/G verification + Orchestrator cross-reference step |
| 19.19.0 | Feat: Verification philosophy operationalization — P/O/G template + Evidence Gate + observation evidence mandate |
| 19.18.0 | Feat: Regressing quality enforcement — anti-pattern rules, agent independence, enriched feedback, anti-partitioning, cross-review integration |
| 19.17.0 | Feat: Anthropic best practices — 14 skill descriptions rewritten, fabricated params removed |
| 19.16.0 | Feat: Rename researching -> investigating, new I(Investigation) document type |
| 19.15.0 | Feat: Regressing D-PT loop — single Discussion wraps all cycles |
| 19.14.0 | Feat: Rename workflow -> light-workflow, remove stale references |
| 19.13.0 | Changed: i18n — translated Korean text in 6 skill documents to English |
| 19.12.0 | Changed: Verification philosophy — observation evidence gates |
| 19.11.0 | Feat: Regressing skill — autonomous D->P->T loop |
| 19.10.0 | Feat: Skill precision optimization — descriptions, triggers, workflow split |
| 19.9.0 | Feat: Mandatory work log for D/P/T/R documents |
| 19.7.0 | Feat: Status cascade — ticket verified auto-closes parent plan and related D/R; reverse propagation constraints prevent premature closure |
| 19.6.0 | Feat: Runtime verification added to workflow (Phase 8/9/10) — mandatory 4th verification element |
| 19.5.1 | Feat: Document templates include execution rules (ticket Execution section, workflow Post-Workflow checklist) |
| 19.5.0 | Feat: Ticket-Workflow 1:1 mapping, post-workflow mandatory documentation |
| 19.4.0 | Feat: 4 document management skills (/discussing, /planning, /ticketing, /researching) with append-only documents and INDEX.md tracking |
| 19.3.0 | Feat: Intent Anchor mechanism — enforceable Intent Comparison Protocol at all meta-review gates |
| 19.2.0 | Fix: Emergency stop hookData.input->hookData.prompt (correct UserPromptSubmit field) |
| 19.1.0 | Feat: Cross-Review as BLOCKING gate (Phase 3.5/6.5/9.5), spot-check scaling, adversarial cross-examination |
| 19.0.0 | Feat: workflow/lessons delivered via skills, workflow compressed 762->367 lines, B9/B10 verification standard in RULES, templates/ removed |
| 18.5.0 | Feat: Orchestrator as Intent Guardian — filter reviewer feedback through original intent, override drift |
| 18.4.0 | Feat: agent orchestration rules — pairing, cross-talk, orchestrator insight; workflow.md parallel execution |
| 18.3.0 | Feat: emergency stop keywords — context replacement on trigger, agent utilization rule |
| 18.2.0 | Feat: workflow agent enforcement rule — must use Task tool for Work/Review Agent phases |
| 18.1.0 | Fix: `CLAUDE_PROJECT_DIR` not propagated to Bash tool — `--project-dir` CLI arg for extract-delta.js/counter.js/load-memory.js, absolute paths and Project Root Resolution in all 6 skills |
| 18.0.0 | Fix: bare `node` PATH failure on Windows Git Bash — find-node.sh cross-platform locator, process.execPath in ensureGlobalHooks, {NODE_PATH} placeholders in skills/commands |
| 17.3.0 | Fix: anchor explicitly overrides Primary working directory |
| 17.2.0 | Feat: project root anchor injection — prevent directory loss after compaction |
| 17.1.0 | Fix: use CLAUDE_PROJECT_DIR instead of hookData.cwd for project root |
| 17.0.0 | Fix: Central cwd isolation via hook-runner.js v2 (reads stdin, sets PROJECT_DIR from hookData.cwd), final() session isolation, CONFIG_PATH dynamic, regex parser compatibility, 20 mock tests |
| 16.0.x | Fix: writeJson() Windows EPERM fallback, getProjectDir walk-up removal, session-aware delta extraction, conditional delta_temp.txt preservation, async check() with session_id |
| 15.4.0 | Change: MIN_DELTA_SIZE 40KB -> 10KB |
| 15.3.0 | Fix: stable hook-runner.js eliminates version-specific paths in settings.json |
| 15.2.0 | Fix: atomic writeJson, init.js preserves index on parse error |
| 15.1.0 | Workaround: auto-register hooks in settings.json via SessionStart (hook bug #10225, #6305), try/catch in counter.js check() |
| 15.0.0 | Fix: Stop->SessionEnd hook, counter interval 50->30 |
| 14.9.0 | Delta: conditional processing, only trigger at >= 40KB |
| 14.8.1 | Workflow: remove presentation-specific section from template |
| 14.8.0 | Workflow: 3-layer architecture (Work Agent + Review Agent + Orchestrator), 11 phases |
| 14.7.1 | Fix: async stdin for Windows pipe compatibility |
| 14.7.0 | Post-compaction detection: inject recovery warning via SessionStart |
| 14.6.0 | PRINCIPLES: imperative commands instead of definitions |
| 14.5.0 | Rename Action Bias -> Completion Drive (Claude's native term) |
| 14.4.0 | Fix: UNDERSTANDING-FIRST requires external user confirmation |
| 14.3.0 | Fix: L1 captures user-typed messages (string content handling) |
| 14.2.0 | PRINCIPLES: understanding-driven rewrite with verification tests |
| 14.1.0 | Action Bias principle in injected RULES |
| 14.0.0 | L1 creation on PostToolUse, L1-based lastMemoryUpdateTs, spread readIndexSafe |
| 13.9.26 | DEFAULT_INTERVAL 100->50 |
| 13.9.25 | Workflow: Orchestrator vs Agent role division |
| 13.9.24 | Counter-based delta gating, interval 25->100 |
| 13.9.23 | UNDERSTANDING-FIRST rule: gap-based verification |
| 13.9.22 | Timestamp double-escaping fix, MEMORY.md auto-warning in SessionStart |
| 13.9.21 | Session restart context recovery rule |
| 13.9.20 | Workflow & lessons system with auto-init templates |
| 13.9.19 | CLAUDE.md marker-based sync (preserves project-specific content) |
| 13.9.18 | Marker-based CLAUDE.md sync (initial implementation) |
| 13.9.16 | Restore CLAUDE.md auto-sync, new rules (Unclear->Ask, Example 2, memory order) |
| 13.9.12 | Understanding-first principle, criticism handling process |
| 13.9.11 | Delta trigger pattern fix (lastMemoryUpdateTs null) |
| 13.9.10 | Commands path resolution fix, legacy cleanup |
| 13.9.9 | 30-second thinking rule with date command verification |
| 13.9.7 | lastMemoryUpdateTs preservation fix in init.js |
| 13.9.5 | Dual timestamp headers (UTC + local) |
| 13.9.4 | Delta extraction append mode, UTC timestamp headers |
| 13.9.3 | Delta cleanup blocked unless logbook.md physically updated |
| 13.9.2 | UTC timestamp unification, migrate-timezone.js tool, interval 5->25 |
| 13.8.7 | Removed experimental context warning feature |
| 13.8.6 | Proportional delta summarization (1 sentence per ~200 words) |
| 13.8.5 | Stronger delta instruction blocking language |
| 13.8.4 | Script path resolution for all skills |
| 13.8.3 | Added 'don't cut corners' rule |
| 13.8.2 | Fixed memory-index.json field preservation on parse errors |
| 13.8.1 | Windows `echo -e` -> `printf` fix |
| 13.8.0 | Auto-trigger L3 generation after rotation |
| 13.7.0 | Path detection fix for plugin cache execution |
| 13.6.0 | UserPromptSubmit-based delta/rotation triggers |
| 13.5.0 | Delta-based auto-save, rules injection via UserPromptSubmit |
| 13.0.0 | Token-based memory rotation, L3 Haiku summaries, integrated search |
| 12.x | Stop hook blocking, L2/L3/L4 workflow improvements |
| 8.x | L1-L4 hierarchical memory system |
