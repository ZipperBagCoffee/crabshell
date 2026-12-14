# Crabshell Plugin Structure (v21.226.0)

**Version**: 21.226.0 | **Author**: ZipperBagCoffee | **License**: MIT

## Overview

Crabshell is a multi-runtime Claude Code / Codex / Antigravity CLI (`agy`) plugin. All hosts use native lifecycle hooks backed by shared turn-state, memory, workflow, compaction, subagent, and completion cores. Behavioral rules live in one source (`scripts/core/rules-text.js`), synced into `CLAUDE.md` on Claude and into `AGENTS.md` (or an already marked `GEMINI.md`) on Codex and agy, with `RULES` injected once at `SessionStart` outside the 9,500-char memory budget only when that host's instruction file is missing or stale. Claude retains automatic SessionEnd capture; Codex supplies synchronous native lifecycle and Interrupt events; agy saves working sessions to `logbook.md` at Stop. All hosts share the D/T/I/K document system (with existing P/H/W readable) and `.crabshell/` storage. Version 21.193.0 replaces the verification runner, manifest and check-watching hooks with direct-use verification (`skills/verifying/SKILL.md`); shared foundations include the single-source document-type/status table (`scripts/core/doc-types.js`), session loaded-skill tracking (`scripts/core/skill-flag.js`), lock wrappers (`scripts/core/memory-lock.js`), one-process Claude event dispatchers (`scripts/adapters/claude/`), write-only Bash, Write/Edit, and Codex `apply_patch` path protection (`scripts/core/path-policy.js`, `scripts/core/shell-writes.js`), 12-char hashed per-session state (`scripts/core/session-state.js`, `scripts/core/session-delta.js`), the SessionStart budget, and the failure/capture/finalization/recovery components.

Codex compatibility is provided in the same repository through a separate `.codex-plugin/plugin.json`, `codex-skills/`, and explicit wrapper scripts. Claude Code and Codex ship from the same repo but activate different manifests; both can share the `.crabshell/` memory and document store.

## Directory Structure

```
crabshell/
├── .crabshell/                       # Crabshell local storage
│   ├── project.md                    # Canonical project description and optional user-confirmed ## Goal shared by all hosts (v21.224.0)
│   ├── memory/                       # Project memory storage
│   │   ├── logbook.md                # Rolling session summary (auto-rotates)
│   │   ├── logbook_*.md               # Rotated archives (L2)
│   │   ├── *.summary.json            # L3 summaries (Haiku-generated)
│   │   ├── memory-index.json         # Rotation tracking & delta state
│   │   ├── delta-jobs/               # Fixed delta inputs and attempt-specific summaries
│   │   ├── completion-control.json   # Execution authorization, active-workflow Stop state, and bounded recovery information, one entry per session (v21.124.0)
│   │   ├── counter.json              # Legacy PostToolUse counter for payloads without a session id
│   │   ├── session-state/<key>/      # Per-session counter, L1 cursor, loaded skills, turn record, goal-sent snapshot (v21.224.0), injected snippets, doc-watchdog edits, path-advisory (12-char SHA-256 hex key; legacy 8-char fallback, v21.205.0)
│   │   ├── project.md                # Preserved legacy description; copied to ../project.md only when absent
│   │   ├── logs/                     # Refine logs
│   │   └── sessions/                 # Per-session archive
│   │       └── *.l1.jsonl            # L1 session transcripts (deduplicated)
│   ├── discussion/                   # Discussion documents (D001, D002...)
│   │   └── INDEX.md
│   ├── plan/                         # Existing plan documents (P001, P002...)
│   │   └── INDEX.md
│   ├── ticket/                       # Discussion tickets (D001_T001...) and older plan tickets
│   │   └── INDEX.md
│   ├── investigation/                # Investigation documents (I001, I002...)
│   │   └── INDEX.md
│   ├── worklog/                      # Worklog documents (W001, W002...) — legacy history (light-workflow retired v21.112.0)
│   │   └── INDEX.md
│   └── knowledge/                    # Knowledge pages (K001, K002...) — verified facts + operational tips
│       └── INDEX.md
│
├── .claude-plugin/                   # Plugin configuration
│   ├── plugin.json                   # Plugin metadata
│   └── marketplace.json              # Marketplace registration
│
├── .agents/plugins/
│   └── marketplace.json              # Codex repo marketplace (native install)
│
├── .codex-plugin/
│   └── plugin.json                   # Codex metadata + explicit hook/skill paths
│
├── .antigravity-plugin/
│   └── plugin.json                   # Antigravity CLI (agy) metadata (v21.195.0)
│
├── hooks.json                        # agy lifecycle hooks (agy reads hooks only from the plugin root) (v21.195.0)
│
├── claude-agents/                    # Claude agent definitions, declared in .claude-plugin/plugin.json (moved from agents/ in v21.195.0: agy rejects model: haiku)
│   ├── memory-summarizer.md          # L3 summary generator (haiku)
│   └── delta-summarizer.md           # Delta content summarizer (haiku)
│
├── commands/                         # Legacy command files (slash commands are skills since v21.132.0)
│   ├── install-agy.md                # Installs Crabshell into agy with its hooks (v21.196.0)
│   └── install-codex.md              # Manual Codex bridge command (v21.94.0)
│
├── hooks/                            # Lifecycle hooks
│   ├── hooks.json                    # Claude Code hook config
│   └── codex-hooks.json              # Codex-native lifecycle + Interrupt, fail-open launchers
│
├── scripts/                          # Core implementation (Node.js)
│   ├── find-node.sh                         # Fallback Node.js locator utility (v18.0.0, hardened v21.99.3)
│   ├── counter.js                           # Main engine
│   ├── load-memory.js                       # Load memory on session start
│   ├── memory-worker.js                     # Detached memory save without the model (v21.220.0)
│   ├── inject-rules.js                      # Turn-state injection (anchors, emergency stop, memory/workflow notices, snippets) and CLAUDE.md rules sync (v21.203.0)
│   ├── _test-project-memory.js              # Setter-to-reader continuity and legacy/conflict preservation
│   ├── _test-project-goal.js                # Project ## Goal parser/gate/stripper/renderer, document Goal: inheritance, and compaction bound (v21.224.0, v21.225.0)
│   ├── _test-goal-hooks.js                  # Cross-host Claude/Codex/agy goal delivery, prompt diffs, worker saturation, codex-memory and progress board/resume (v21.224.0, v21.225.0)
│   ├── _test-host-sync.js                   # Cross-host auto-sync triggers, lock/notice safety, agy/Codex upgrade & junction tests (v21.225.0)
│   ├── _test-codex-docs.js                  # Installed launchers and direct discussion-to-ticket creation in a consumer project
│   ├── fixtures/hook-payloads/              # Captured success/failure JSON and provenance README
│   ├── shared-context.js                    # Worker prompt contract + SUBAGENT_CHECKLIST (derived from core/rules-text.js WORKER_RULE_LINES, v21.203.0)
│   ├── subagent-context.js                  # Bounded worker contract injection
│   ├── extract-delta.js                     # L1 delta extraction
│   ├── constants.js                         # Centralized configuration
│   ├── init.js                              # Project initialization
│   ├── search.js                            # L1/L2/L3 integrated search
│   ├── memory-rotation.js                   # Token-based rotation
│   ├── transcript-utils.js                  # Shared stdin/transcript utilities (v21.0.0)
│   ├── refine-raw.js                        # raw.jsonl -> l1.jsonl conversion
│   ├── regressing-state.js                  # Regressing phase tracker (v19.23.0)
│   ├── append-memory.js                     # Prepare/finalize CLI and legacy summary append
│   ├── regressing-guard.js                  # PreToolUse regressing skill enforcement (v19.23.0)
│   ├── path-guard.js                        # Path guard entry: blocks Bash and Write/Edit writes into another project's .crabshell (v21.203.0), notices reads, logbook Edit/shrink block directing to scripts/append-memory.js
│   ├── web-guard.js                         # PreToolUse WebFetch/WebSearch guard — raw-fetch redirect, ordered searchOrder (exa → tavily → gemini → gpt → WebSearch, v21.203.0), block/warn/off modes
│   ├── best-answer.js                       # Stop: best-answer question once per prompt pointing to the CLAUDE.md "Before every answer" rule, interactive Claude user-started turns only (v21.178.0, v21.192.0, v21.203.0)
│   ├── clean-claude.js                      # /crabshell:clean-claude: --list and --apply global CLAUDE.md/rules/*.md cleanup + settings.json merge (autoMemoryEnabled: false, permissions.deny with //abs under CLAUDE_CONFIG_DIR) + timestamped settings.json backup (v21.203.0, v21.205.0)
│   ├── clear-claude-memory.js               # /crabshell:clear-claude-memory: lists and moves <config>/projects/*/memory/ to backup without deleting (v21.203.0)
│   ├── clean-memory.js                      # /crabshell:clean-memory: lists unused .crabshell/memory/ files, .bak copies, and finished delta-jobs/ (keeping live .lock/.tmp/.steal), locks memory-index, moves to .crabshell/backup/<timestamp>/memory/ continuing past per-item errors, and runs counter.js compress for .l1.jsonl/.raw.jsonl/.md (v21.204.0, v21.205.0)
│   ├── progress.js                          # /crabshell:progress command: board, show, history, evidence, resume (read only) and correct, alias, unlink (append a change, then read the item again)
│   ├── core/progress-sources.js             # Lists a project's record files (documents, INDEX.md lists, logbook and archives) and reads one file into evidence records; read only
│   ├── core/progress.js                     # getProgress links evidence, decisions, pending checks and corrections by ID, title, alias or changed path
│   ├── core/progress-store.js               # .crabshell/progress/: index.json (rebuildable cache, locked atomic publish, newer format never overwritten) and changes.jsonl (append-only corrections); snapshot, appendChange
│   ├── core/progress-view.js                # Paged board, warning counts, detail, history, evidence and resume from one getProgress result (ko/en)
│   ├── core/progress-context.js             # Hook bridge: read-only fast lookup, ready only when complete and one item with sources is selected; index refresh after a save; Codex observed file changes
│   ├── _test-progress.js                    # Sources, lookup and shared search over projects named in Korean and English
│   ├── _test-progress-upgrade.js            # Store on old-shaped projects: nothing written outside progress/, rebuilds, retries, conflicts, missing originals, clean-memory exclusion
│   ├── _test-progress-view.js               # Board, detail and resume rendering; the command's parser, reads and writes
│   ├── _test-progress-context.js            # Task selection, handoff, compaction, fallback and per-session file changes
│   ├── _test-progress-integration.js        # Real modules end to end: first open read only, index after a save, correction, simulated older version, update again, concurrent corrections, two sessions, sizes and times
│   ├── guard-record.js                      # Development tool: guard record backfill, summary, check (v21.179.0)
│   ├── guard-experiment.js                  # Development tool: one guard on and off over scenario folders, judged from files, control scenario (v21.185.0)
│   ├── fixtures/guard-experiments/          # Two seed scenarios: a self-verified fix and a control (tool proof only, v21.185.0)
│   ├── core/claude-backup.js                # Shared timestamped backup helper for clean-claude, clear-claude-memory, and clean-memory (v21.203.0)
│   ├── core/memory-usage.js                 # Derives used .crabshell/memory/ entry names, prefixes, and runtime suffixes (.lock/.tmp/.steal) from runtime scripts without a hardcoded leftover list (v21.204.0, v21.205.0)
│   ├── core/path-policy.js                  # Host-neutral memory path policy: blocks Bash, Write/Edit, and Codex apply_patch writes into another project's .crabshell or logbook.md (v21.203.0, v21.205.0); other-project read advisory once per session and target project (v21.202.0)
│   ├── core/shell-writes.js                 # Static Bash analysis: .crabshell paths named and whether written (v21.125.0); writtenShellPaths, the files a command writes (v21.212.0; downloaders write only their output option, option values and chmod modes are not files, v21.213.2)
│   ├── core/post-compact-effects.js         # Compaction log and regressing-state note; Claude SessionStart(compact), Codex PostCompact (v21.125.0)
│   ├── core/codex-app-server.js             # Codex JSON-RPC/CLI capability client (v21.104.0)
│   ├── core/first-turn-context.js           # Runtime anchors (Node.js Path, Project Root Anchor, Timezone) and post-compaction warning (per-turn rules copy removed v21.203.0)
│   ├── core/turn-id.js                      # The host's session and turn numbers (prompt_id / turn_id) (v21.154.0)
│   ├── core/turn-state.js                   # Per-session turn record: rule block added, latest user intent (v21.154.0); turn's first prompt (v21.156.0)
│   ├── core/memory-notice.js                # Memory notices once per turn: answer-first on questions, a skipped save comes back first (v21.156.0)
│   ├── core/memory-context.js               # Shared SessionStart selection with preserving legacy-description copy
│   ├── core/execution-lifecycle.js          # Shared execution-authorized cleanup/reset with host data isolation (Claude MEMORY.md warning write removed v21.203.0)
│   ├── core/claude-md-rules.js              # Managed rules block sync for CLAUDE.md/AGENTS.md/GEMINI.md (syncRulesToFile), exact legacy heading cleanup, ordered marker parsing, own-source-checkout guard (v21.155.0, v21.205.0)
│   ├── core/workflow-context.js             # Restart-safe active D/P/T recovery (reads ticket status from ticket/INDEX.md first; read-only worklog/ W excluded from Stop block, v21.203.0)
│   ├── core/compaction-context.js           # Shared compact/restart recovery context
│   ├── core/subagent-context.js             # Shared task-specific child context (reads ## Constraints / ## Scope; Model Routing injection removed v21.203.0)
│   ├── core/completion-control.js           # Execution authorization, active-workflow Stop continuation, and interruption handling (v21.193.0: parent check-evidence gate and subagent start/stop tracking removed)
│   ├── core/tool-shape.js                   # Shell calls and file writes known by payload shape, plus isGitCommit and isToolFailure (v21.153.0, v21.193.0)
│   ├── core/dispatch.js                     # One check runner for Claude and Codex hooks: lazy load and try per check (v21.153.0)
│   ├── core/guard-fires.js                  # One line per guard block or notice a hook sent, after the output (v21.179.0)
│   ├── core/rules-text.js                   # Sole source of behavioral rules (RULES, WORKER_RULE_LINES, hasCurrentRulesBlock, sessionStartRulesNotice) and CLAUDE.md sync wrapper (v21.203.0)
│   ├── core/doc-types.js                    # Single source of DOC_TYPES (creatable D/T/I/H/K, H again since v21.212.0), terminal/active status sets, emergency keywords, ticket sources, and document path patterns (v21.203.0)
│   ├── core/limits.js                       # Time limits: regressing staleness, HOST_SYNC_STALE_MS (v21.225.0; SKILL_ACTIVE_TTL_MS removed v21.203.0)
│   ├── core/host-sync.js                    # Cross-host auto-upgrade core: global autoSyncHosts config, cache detection, semver guard, run lock, agy/Codex sync and one-time startup notice (v21.225.0)
│   ├── sync-hosts.js                        # Cross-host sync CLI and detached SessionStart background worker (--status/--enable/--disable/--dry-run/--force, v21.225.0)
│   ├── core/memory-budgets.js               # Memory size budgets (PREVIOUS_SUMMARY_CHARS: 1200, v21.203.0; GOAL_WORKER_MIN_CHARS: 60 for saturated host fallback, v21.224.0) and archive timestamps
│   ├── core/memory-index-file.js            # Memory index read/update, token estimates, L1 timestamps (from utils, v21.158.0)
│   ├── core/file-lock.js                    # Owner-token file lock: memory index lock (from utils, v21.158.0); per-holder wait and refusal retry (v21.183.2)
│   ├── core/transcript.js                   # Transcript path, last user message, and currentTurn tool calls with input (v21.203.0)
│   ├── core/regressing-phase.js             # Regressing skill-call detection and phase advance (from regressing-state, v21.158.0)
│   ├── core/doc-lookup.js                   # findDocument/readSection (from subagent-context, v21.158.0)
│   ├── core/project-memory.js               # project.md readers plus single-source ## Goal parser/gate/stripper/renderer, document Goal: reader with ticket inheritance, and brownfield onboarding check (v21.158.0, v21.224.0)
│   ├── core/state-lock.js                   # Serialize state-file writers (3 s per holder, 7 s per process, v21.183.2)
│   ├── core/cut.js                          # Cutting text or lists with a marker that says how much was cut (v21.185.0)
│   ├── core/state-file.js                   # State JSON reads: corrupt original copied aside, newer-version file marked not to be overwritten (v21.185.0)
│   ├── core/guards-off.js                   # CRABSHELL_GUARDS_OFF: guards switched off for a session (v21.185.0)
│   ├── core/experiment-*.js                 # guard-experiment parts: scenarios, session, evidence, run, self-test (v21.185.0)
│   ├── core/hook-capture.js                 # Optional raw inputs and separate capture metadata
│   ├── core/delta-transaction.js            # Fixed input, retry-aware finalization, owned-file cleanup, and empty delta-jobs/<id> folder removal (v21.205.0)
│   ├── core/memory-lock.js                  # Shared index/rotation locks; tryWithMemoryIndex/tryWithMemoryRotation skip when busy (v21.127.0)
│   ├── core/skill-flag.js                   # Session loaded-skills record (noteSkillLoaded, noteSkillName v21.212.0, loadedSkills, clearLoadedSkills) and regressing skill detection; active-skill write gate removed v21.203.0
│   ├── core/index-rows.js                   # One reader for INDEX.md rows: bare or wikilinked ID, status, cells, link target (v21.131.0); indexStatusChanges — the status changes of one write (an edit applied to the file, a whole write, a Codex patch), shared by docs-guard and log-guard (v21.214.0)
│   ├── core/discussion-close.js             # Closing Check before a discussion is concluded or abandoned: closingCheckProblems — a row per Intent Anchor item, log entry and ticket; unverified tickets left with a dated user decision (v21.214.0)
│   ├── core/plan-entry.js                   # Does a discussion have a plan / a ticket its Implementation Details (v21.135.0); combines missing Reader Structure and design lines in one message (v21.202.0); acceptanceCriteria — numbered "AC1:" criteria (v21.214.0)
│   ├── core/work-gate.js                    # work-gate: a project file edit needs this session's open ticket or hotfix and its Skills-line skills opened; skillFolders (installed, skillFile), skillReadIn for Codex/agy; a subagent's edit counts its own opened skills, claudeSkillDirs/skillFileIn name the SKILL.md in its block (v21.212.0, v21.212.1, v21.213.2); stage 3c: a file the active ticket's Implementation Details or hotfix's Fix does not name is blocked (namesFile, v21.214.0)
│   ├── core/memory-entry.js                 # Shared summary timestamp format
│   ├── core/recovery-context.js             # Bounded historical request/check/pause context
│   ├── core/support-state.js                # Seven-state live doctor model
│   ├── adapters/codex/                      # Native synchronous lifecycle and Interrupt adapters
│   ├── adapters/agy/                        # agy hooks: session-start, pre-invocation, pre-tool-use, post-tool-use, stop; hook-contract.js maps agy's camelCase payloads (v21.195.0)
│   ├── core/agy-transcript.js               # Reads agy transcript_full.jsonl for memory and session intent (v21.195.0)
│   ├── adapters/claude/                     # One process per Claude event: pre-tool-use.js, post-tool-use.js, dispatch.js (v21.125.0); post-tool-batch.js, prompt-expansion.js (v21.184.0)
│   ├── completion-controller.js             # Single Claude Stop owner retaining doc-watchdog and best-answer checks
│   ├── codex-doctor.js                      # Cross-runtime source/cache/hook/trust/behavior/drift diagnostics
│   ├── codex-memory.js                      # Manual Codex memory load/save/search/status
│   ├── _test-cross-platform-native-hosts.js # Windows/Linux clean-profile CLI matrix
│   ├── _test-codex-windows-hook-command.js  # Windows hook output + loader/rejection fail-open regression
│   ├── _test-linux-native-hosts.sh          # Disposable Linux Node/current-CLI provisioner
│   ├── run-orchestration-corpus.js          # Live Codex A/B orchestration behavior runner (v21.105.0)
│   ├── docs-guard.js                        # PreToolUse content-only document guard (skill-first gate removed v21.203.0): requires Plan, Implementation Details, Reader Structure, design/Skills lines on new discussion tickets, ## Constraints on investigations, and append-only ## Discussion Log (Edit + Write) during regressing; closing a discussion needs its Closing Check (core/discussion-close.js), new D tickets need numbered criteria, regressing allows new IA/Out of Scope lines and the Closing Check (v21.214.0)
│   ├── log-guard.js                         # PreToolUse ticket status check — done/verified need filled result sections (v21.131.0; Intent Fidelity v21.135.0); planned skills need a Result and a passing Check (v21.200.0); combines both failures into one block reason (v21.202.0); a numbered ticket is verified only with a pass/left line per criterion, gaps handed on, Intent Fidelity as a table and no empty Final Verification sub-heading; on Codex and agy too (v21.214.0)
│   ├── skill-check.js                       # After the first batch of a prompt with no skill opened: one reminder (PostToolBatch, v21.184.0)
│   ├── core/prompt-origin.js                # Whether the user typed this prompt, from its transcript entries (promptSource/turnOrigin; v21.188.0)
│   ├── special-cases.js                     # CLI: one-case edit candidates, --diff [base] / --all [path] / --json (v21.213.0)
│   ├── core/special-case.js                 # findSpecialCases (four shapes, diff and static modes), writeChanges (v21.213.0)
│   ├── core/special-case-notice.js          # record at PostToolUse, flush one line per prompt before the next model call; Kind line skips (v21.213.0)
│   ├── core/notice-queue.js                 # push/take: notices queued in session state at PostToolUse, shown before the next model call (v21.215.0)
│   ├── core/worktree-check.js               # Linked git worktrees read from git's files (no git process), tickets' ## Worktrees lines, discussions whose tickets all ended, notice texts (v21.215.0)
│   ├── core/worktree-notice.js              # record at PostToolUse (new worktree; last ticket of a discussion ended), flush before the next model call, session-start baseline (v21.215.0)
│   ├── core/once-notice.js                  # shownKeys/saveShownKeys: a notice once per prompt and key (v21.213.0)
│   ├── home-path-notice.js                  # After a successful git commit: added lines that hold the home folder path, named file:line (PostToolUse, v21.186.0)
│   ├── core/user-words.js                   # The person's words in a session transcript: typed, queued, accepted suggestion, desktop prompt, queued_command human (v21.189.0); question answers, denial notes, typed command args, in-order quotes, forward index in session state (v21.190.0)
│   ├── core/claude-config-dir.js            # Claude Code's configuration folder: CLAUDE_CONFIG_DIR or ~/.claude (v21.189.0)
│   ├── rule-source-notice.js                # After rules are added to a rule file or a new [Project] line: where they must come from (PostToolUse, v21.189.0; Claude auto-memory branch removed v21.203.0)
│   ├── _test-clean-claude.js                # /crabshell:clean-claude list/apply, backup, strict settings.json validation and deduplicated deny merge (v21.203.0)
│   ├── _test-clear-claude-memory.js         # /crabshell:clear-claude-memory preview, backup move, isolation from .crabshell/memory/ and <config>/memory/ (v21.203.0)
│   ├── _test-clean-memory.js                # /crabshell:clean-memory script-derived usage classification, live lock/tmp preservation, partial-failure continuation, real .l1.jsonl/.raw.jsonl bundling, and empty/missing folder handling (v21.204.0, v21.205.0)
│   ├── _test-agy-adapters.js                # Basic payload tests for all 5 agy adapters, root hooks.json, and install-agy.js --dry-run (v21.205.0)
│   ├── _test-d209-t003.js                   # Regression tests for saveCountSkipTools, once-per-session snippets, SessionEnd mutating tools, agy Stop/PostToolUse/Edits, Codex apply_patch logbook, 12-char session keys, and web-guard searchTools (v21.205.0)
│   ├── _test-d207-contracts.js              # Single-source rules, Codex/agy AGENTS.md/GEMINI.md sync and SessionStart rules injection, E5 Stop block regression, D207 guard contracts (v21.203.0, v21.205.0)
│   ├── _test-path-guard.js                  # Path-guard unit tests + shell var resolution tests (v20.0.0, v21.8.0)
│   ├── _test-best-answer.js                 # Question once per prompt, deferral, other checks after it, settings, -p skip (v21.178.0)
│   ├── _test-skill-check.js                 # Reminder once per prompt, opened-skill records, subagents skipped, real payloads (v21.184.0)
│   ├── _test-home-path-notice.js            # Spellings of the home path, added lines only, no git call off a finished commit, the Claude hook output (v21.186.0)
│   ├── _test-rule-source-notice.js          # Rule files, memory and [Project] lines noticed once per file and prompt; none declared; earlier layout read only (v21.189.0)
│   ├── _test-user-words.js                  # Comparison form, in-order quotes in one message, new sources and their twins, index resume and time budget (v21.190.0)
│   ├── _test-cut-markers.js                 # Markers at the limit, at limit+1, and at each cutting place of the memory path (v21.185.0)
│   ├── _test-state-files.js                 # Corrupt copy, newer file not overwritten, delta queue kept, completion-control cuts (v21.185.0)
│   ├── _test-guard-experiment.js            # Guard switch per name, self-test that fails on a broken harness (v21.185.0)
│   ├── _test-doc-commands.js                # Options of documented node commands against the script's parser or source (v21.185.0)
│   ├── _test-guard-fires.js                 # Fire record from real hook processes, fail-open, rotation, keys, model (v21.179.0)
│   ├── _test-guard-record.js                # Transcript backfill, summary lines, wired-guard check (v21.179.0)
│   ├── _test-web-guard.js                   # Web-guard subprocess + unit tests — block/warn/off, MCP detection, plugin servers (v21.174.0), fail-open (v21.114.0)
│   ├── _test-log-guard.js                   # Log-guard unit/integration tests (v21.4.0, v21.11.0)
│   ├── _test-inject-rules.js                # inject-rules.js export + behavioral tests (v21.6.0)
│   ├── _test-inject-per-turn.js             # Memory snippets match whole words (Latin scripts) and skip pronouns; a same-turn message gets only changed sections; no index lock at frequency 1 (v21.191.0)
│   ├── _test-counter.js                     # counter.js export + subprocess + lock + pruning + offset tests (v21.10.0)
│   ├── _test-extract-delta-skip.js          # Skipping the committed L1 prefix equals reading from the start: renamed, shrunk, rewritten, mid-line, abandoned job, earlier baseline (v21.191.0)
│   ├── _test-refine-raw-sources.js          # L1 keeps typed and queued messages (a late-delivered one timed after the lines before it), notes task notifications, drops compact and meta text, names skills (v21.191.0)
│   ├── doc-watchdog.js                      # Doc-update omission checks: recordEdit/gateEdit/stopReason, any project file outside .git/ and .crabshell/ counts as code (v21.18.0, v21.125.0, v21.154.0, v21.193.0); skips agent_id (v21.201.0); warns once per un-reset stretch (v21.202.0)
│   ├── _test-doc-watchdog.js                # doc-watchdog.js integration suite: per-session record, INDEX status, owner, execution turn (v21.18.0, v21.154.0)
│   ├── _test-post-tool-hot-path.js          # doc-watchdog gates only when regressing is active, records code edits while off, resets on doc writes, and skips outside files (v21.191.0, v21.193.0)
│   ├── _test-restriction-controls.js        # Lifted restrictions paired with writes that stay blocked (v21.125.0)
│   ├── _test-work-gate.js                   # work-gate through real Claude, Codex and agy hook processes; codex-docs hotfix and the docs-guard H check (v21.212.0); W9 subagent skills after the main agent's compaction, W6b/W6c downloader and option values (v21.213.2); U1-U6 unplanned files (v21.214.0)
│   ├── _test-worktree-check.js              # Real git worktrees in temp repos: list, ticket lines, new-worktree and cleanup notices on Claude/Codex/agy, close gate, session-start line (v21.215.0)
│   ├── _test-discussion-close.js            # Closing Check, numbered criteria and regressing allowances through real Claude, Codex and agy hook processes; partial-row INDEX edits (v21.214.0)
│   ├── _test-tool-shape.js                  # Shell calls and file writes known by shape; hook routing (v21.153.0)
│   ├── _test-skill-text-contract.js         # Skill texts match the plugin (v21.153.0)
│   ├── _test-turn-state.js                  # One rule block per host turn; latest user intent (real captured payloads) (v21.154.0)
│   ├── _test-stop-latest-user.js            # A question or reprimand after a request ends the turn without "continue" (v21.154.0)
│   ├── _test-memory-notice.js               # Memory notice decisions: turn's first prompt, wording by intent, skipped save comes back first (v21.156.0)
│   ├── _test-memory-notice-timing.js        # The prompt hook with real captures: once per turn, answer first, injection frequency, error fallback (v21.156.0)
│   ├── _test-single-source.js               # One definition per shared value across shipped scripts (v21.127.0)
│   ├── _test-rules-and-injection.js         # Advisor line and unified rule wording; where the project description is injected (v21.127.0); this repository's CLAUDE.md matches RULES (v21.155.0)
│   ├── _test-claude-md-sync.js              # CLAUDE.md follows the installed rules at SessionStart and every execution prompt; questions read-only; own source checkout kept (v21.155.0)
│   ├── _test-d-parent-tickets.js            # Guards, the Codex document tool and phase changes treat D###_T### like P###_T### (v21.130.0)
│   ├── _test-d-t-skills.js                  # Skill instructions for D (with the plan) -> T; existing P/H updates kept (v21.130.0)
│   ├── _test-index-rows.js                  # INDEX rows copied from this repository; every consumer; unfinished ticket sections (v21.131.0)
│   ├── _test-compaction-skills.js           # Skill bodies within the compaction re-attach budget; docs-guard update-call hint (v21.132.0)
│   ├── _test-memory-loading.js              # Hand-save path, SessionStart memory notes/dropped parts/knowledge, snippet de-duplication (v21.132.0)
│   ├── _test-rule-wording.js                # Rule wording from I091 (v21.132.0); git-record rule (v21.134.0); diff-only verification (v21.139.0)
│   ├── _test-memory-save-directive.js       # Mandatory memory-save/rotation notices, 20KB cadence, backlog parts (v21.133.0)
│   ├── _test-plan-first-docs.js             # Plan section, ticket Implementation Details / Intent Fidelity, result-vs-discussion steps (v21.135.0)
│   ├── _test-plan-first-guards.js           # No ticket before its discussion's plan; no verified without Intent Fidelity (v21.135.0)
│   ├── _test-regressing-stale.js            # One regressing staleness decision; each caller's missing-time answer (v21.128.0)
│   ├── _test-hook-wiring-cost.js            # Synchronous hook processes per tool call; Stop starts no child (v21.125.0)
│   ├── _test-claude-dispatcher-parity.js    # Old separate guards vs the PreToolUse dispatcher (v21.125.0)
│   ├── _test-claude-dispatchers.js          # Moved behavior: compact effects, Read notice, inline observers, stdout, fail-open (v21.125.0)
│   ├── shared-context.js                    # Shared constants/functions for cross-hook reuse (v21.21.0)
│   ├── subagent-context.js                  # SubagentStart hook — inject project constraints + rules into sub-agents (v21.21.0)
│   ├── _test-shared-context.js              # shared-context.js test suite (v21.21.0)
│   ├── _test-subagent-context.js            # subagent-context.js test suite (v21.21.0)
│   ├── _test-plugin-agents.js               # This plugin's summarizer agents get no worker context; other agents unchanged (v21.191.0)
│   ├── _test-regressing-guard.js            # regressing-guard.js 7-test suite — phase gates + IA-2 agent section validation (v21.41.0)
│   ├── _test-regressing-guard-edge-cases.js # regressing-guard.js 14 edge-case tests — absent heading, fail-open paths (v21.41.0)
│   ├── _test-inject-rules-classification.js
│   ├── _test-parallel-reminder.js           # Shared guidance reaches workers without a per-turn reminder
│   ├── utils.js                      # Shared utilities (getStorageRoot, getProjectDir)
│   ├── lint-obsidian.js              # 5-check Obsidian document linter (orphans, wikilinks, stale, frontmatter, INDEX) (v21.70.0)
│   ├── search-docs.js                # BM25 full-text search across D/P/T/I/H/W/K documents (v21.72.0, hotfix/ added v21.75.0)
│   ├── install-agy.js                # Claude-installed copy -> agy plugin install, pre-uninstall JSON/downgrade/self-install checks, auto-rollback backup and post-install version/hooks verification (v21.196.0, v21.225.1)
│   ├── install-codex.js              # Legacy/development Claude checkout -> Codex bridge + locked native-first refresh (`--bridge-only` skips native) + downgrade/third-party link guards + `~/.codex/config.toml` sandbox_mode (v21.94.0, v21.221.1, v21.225.1)
│   ├── core/codex-sandbox.js         # ensureSandboxMode: top-level sandbox_mode in Codex config text (v21.221.1)
│   └── migrate-obsidian.js           # Frontmatter + wikilink migration; --generate-digest; hotfix + knowledge sections (v21.75.0)
│
├── skills/                           # Slash command skills (26 total)
│   ├── sync-hosts/SKILL.md           # /crabshell:sync-hosts (cross-host auto-sync status, toggle and manual upgrade, v21.225.0)
│   ├── progress/SKILL.md             # /crabshell:progress (progress board, work item detail and resume, link corrections)
│   ├── clean-claude/SKILL.md         # /crabshell:clean-claude (user-only: global CLAUDE.md/rules cleanup + settings.json merge) (v21.203.0)
│   ├── clear-claude-memory/SKILL.md  # /crabshell:clear-claude-memory (user-only: move Claude auto memory folders to backup) (v21.203.0)
│   ├── codex-delegation/SKILL.md     # /crabshell:codex-delegation (Claude -> Codex /codex:rescue guidance) (v21.203.0)
│   ├── memory-delta/SKILL.md         # Mandatory delta save: prepare → background summarizers per part → finalize (v21.133.0)
│   ├── memory-rotate/SKILL.md        # Auto-trigger L3 generation
│   ├── save-memory/SKILL.md          # /crabshell:save-memory
│   ├── load-memory/SKILL.md          # /crabshell:load-memory
│   ├── search-memory/SKILL.md        # /crabshell:search-memory
│   ├── clean-memory/SKILL.md         # /crabshell:clean-memory (user-only: move unused .crabshell/memory/ items to backup + compress 30+ day sessions) (v21.204.0)
│   ├── setup-project/SKILL.md        # /crabshell:setup-project
│   ├── discussing/SKILL.md           # /crabshell:discussing (D documents)
│   ├── discussing/references/pipeline.md # one table of what each D/T/H stage needs before the next (v21.214.0)
│   ├── planning/SKILL.md             # /crabshell:planning (existing P documents)
│   ├── ticketing/SKILL.md            # /crabshell:ticketing (T documents)
│   │   └── references/ticket-template.md # Ticket document template (v21.132.0)
│   ├── investigating/SKILL.md        # /crabshell:investigating (I documents)
│   ├── regressing/SKILL.md           # /crabshell:regressing (D→T cycles)
│   │   └── references/                # session-start, anti-patterns, cycle-verification, final-report
│   ├── (light-workflow retired v21.112.0 — one-pass work records via discussion + ticket)
│   ├── verifying/SKILL.md            # /crabshell:verifying (direct-use verification and the one-pass Verify flow; rewritten v21.193.0, v21.221.0)
│   ├── status/SKILL.md               # /crabshell:status (plugin healthcheck)
│   ├── lint/SKILL.md                 # /crabshell:lint (Obsidian document lint checks) (v21.70.0)
│   ├── search-docs/SKILL.md          # /crabshell:search-docs (BM25 document search) (v21.72.0)
│   ├── knowledge/SKILL.md            # /crabshell:knowledge (K-page creation + view) (v21.74.0)
│   ├── finding-special-cases/SKILL.md # /crabshell:finding-special-cases (one-case edits: broken assumption, every place it holds) (v21.213.0)
│   ├── finding-dead-code/SKILL.md    # /crabshell:finding-dead-code (find code nothing reaches, check code included) (v21.194.0)
│   ├── structuring/SKILL.md          # /crabshell:structuring (structure for the person who receives the result) (v21.144.0)
│   └── hotfix/SKILL.md               # /crabshell:hotfix (a small change: H document written right before the edit; append to existing H records) (v21.75.0, v21.212.0)
│
├── codex-skills/                     # Codex-native bundled skills (19 total)
│   ├── sync-hosts/scripts/           # Cross-host sync skill + junction-safe sync-hosts.js wrapper (v21.225.0)
│   ├── setup-project/                # Project concept and 4-path ## Goal setup + open-document linking (v21.224.0)
│   ├── progress/scripts/             # Progress board skill + progress.js wrapper (runs scripts/progress.js from the installed plugin)
│   ├── load-memory/scripts/          # Installed-cache memory wrapper
│   ├── save-memory/scripts/          # Installed-cache memory wrapper
│   ├── search-memory/scripts/        # Installed-cache memory wrapper
│   ├── status/                       # Live Codex doctor skill + wrapper
│   ├── claude-to-agents/scripts/     # Installed-cache CLAUDE.md → AGENTS.md wrapper (v21.162.0)
│   ├── finding-dead-code/            # Unused-code discovery skill (v21.194.0)
│   ├── finding-special-cases/scripts/ # One-case edit finder + special-cases.js wrapper (v21.213.0)
│   ├── structuring/                  # Reader-first structuring skill (v21.144.0)
│   ├── verifying/                    # Direct-use verification and the Verify flow (v21.221.0)
│   └── {discussing,planning,ticketing,investigating,hotfix,knowledge,regressing}/scripts/codex-docs.js
│
├── ARCHITECTURE.md                   # System architecture
├── USER-MANUAL.md                    # User manual
├── CLAUDE.md                         # Critical rules (auto-managed by plugin)
├── README.md                         # Project documentation
├── CHANGELOG.md                      # Version history
├── .gitattributes                    # LF line ending enforcement (v21.6.0)
└── STRUCTURE.md                      # This file
```

## Codex Compatibility Layout

The repository intentionally keeps Claude and Codex runtime surfaces side by side:

| Path | Runtime | Purpose |
|------|---------|---------|
| `.claude-plugin/plugin.json` | Claude Code | Claude plugin metadata and install entrypoint |
| `hooks/hooks.json` | Claude Code | Automatic lifecycle hooks |
| `commands/` | Claude Code | `install-agy.md` and `install-codex.md` only; every other slash command is a skill in `skills/` |
| `skills/` | Claude Code | Claude-oriented skill instructions |
| `.agents/plugins/marketplace.json` | Codex | Repo-scoped native marketplace entry (`source.path: "./"`) |
| `.codex-plugin/plugin.json` | Codex | Codex metadata plus explicit `codex-skills/` and `hooks/codex-hooks.json` paths |
| `hooks/codex-hooks.json` | Codex | Synchronous native lifecycle and Interrupt events with loader/rejection fail-open launchers; prevents default Claude-hook discovery |
| `codex-skills/` | Codex | Memory/doctor wrappers and seven document launchers requiring an absolute project target |
| `scripts/codex-memory.js` | Codex | Explicit memory load/save/search/status with shared project-description resolution |
| `scripts/codex-docs.js` | Codex | Shared document engine (creates D/T/I/K since v21.203.0, H again since v21.212.0 with required `--skills`; P/W stay readable/log-only); installed launchers require absolute `--project-dir` |
| `scripts/codex-doctor.js` | Shared status | Live Claude/Codex installed, activated, trusted, behavior-verified, degraded, drifted, and unsupported diagnosis |
| `scripts/core/path-policy.js` | Shared | Host-neutral path policy used by Claude and Codex adapters |
| `scripts/core/{first-turn-context,memory-context,workflow-context,compaction-context,subagent-context,completion-control}.js` | Shared | Runtime anchors, canonical project memory/workflow recovery, and active-workflow completion control consumed by native hook manifests |
| `scripts/claude-to-agents.js` | Codex | `CLAUDE.md` to `AGENTS.md` conversion |
| `scripts/install-agy.js` | Claude Code -> agy | Installs the Claude-installed copy with its agy hooks |
| `scripts/install-codex.js` | Claude Code -> Codex | Legacy/development manual bridge; native marketplace installation is the default |

Installing one runtime does not activate the other runtime. Claude and Codex each load their own manifest and native adapters; neither launches or requires the other. Both load shared memory/workflow state and apply active-workflow completion semantics; a legacy-only project description may be copied to the canonical path during a read. Claude retains automatic SessionEnd capture; behavioral pressure/sycophancy/scope hooks are unwired. Fixed-count, role-collapse, and behavior-verifier hooks are retired from both runtimes.

Document launchers resolve the shared engine from the installed plugin and require an absolute `--project-dir`. For new work, `discussing` records the plan and `ticketing` passes the confirmed discussion ID as `--parent`. The `planning` folder still contains a launcher, but its skill only updates existing P logs.

## Core Scripts

### scripts/find-node.sh
Fallback Node.js locator utility:
- 6-stage fallback: NODE_BIN env → PATH → Windows paths → nvm/volta/fnm → Homebrew → Linux paths
- Windows/WSL guard: checks `/mnt/c/Program Files/...` and protects optional `$PROGRAMFILES` variables with `${VAR:-}` expansion
- Retained for fallback/manual paths; since v21.99.3 `hooks/hooks.json` runs hook scripts through direct `node` commands by default

### scripts/regressing-state.js
Regressing phase tracker (v19.23.0):
- `getRegressingState()`: Read `.crabshell/memory/regressing-state.json`, return null if inactive; `isRegressingStale()`
- Since v21.158.0 the rest lives in `scripts/core/`, so a check that only reads the state does not read them: `regressing-phase.js` `detectRegressingSkillCall()` (Skill calls for planning/ticketing/discussing in PostToolUse) and `advancePhase()` (planning→ticketing→execution)

### scripts/counter.js
Main automation engine with commands:
- `check`: Increment counter (default interval 30 since v21.201.0; skips subagent `agent_id` payloads and `saveCountSkipTools`, default `["Poll"]`, since v21.205.0), create/update L1 + trigger save at threshold, check rotation, detect regressing skill calls
- `final`: Session end handler (persists sessions with mutating/delegation tools even on a trailing question since v21.205.0), create L1, cleanup duplicates, prune old L1 (>30 days)
- `reset`: Reset counter to 0
- `search-memory`: Search L1/L2/L3 layers (--deep for L1)
- `compress`: Archive 30+ day session files (`.l1.jsonl`, `.raw.jsonl`, and legacy `.md`) into `sessions/archive/`

### scripts/refine-raw.js
L1 generation:
- `refineRaw()`: Async raw.jsonl to l1.jsonl conversion
- `refineRawSync(inputPath, outputPath, startOffset)`: Sync version for PostToolUse hook, optional byte offset for incremental reads (v14.0.0, v21.10.0)
- Line kinds (v21.191.0): `user` (the person's text, and a message typed while a turn ran: a `queued_command` attachment, timed just after the latest line before it with its typed time in `typedAt`), `assistant`, `tool` (a Skill call keeps `skill`; a call with a description keeps it as `desc`, v21.191.2; a call with no input makes no line), `notice` (a user entry another sender started, such as a task notification: `kind` and its first worded text); compact summaries and meta text (`core/user-words.js` `hidden`) are left out

### scripts/constants.js
Centralized configuration:
- `ROTATION_THRESHOLD_TOKENS`: 23750 (25000 * 0.95)
- `CARRYOVER_TOKENS`: 2375 (2500 * 0.95)
- `MEMORY_DIR`, `SESSIONS_DIR`, `INDEX_FILE`, `MEMORY_FILE`
- `DELTA_TEMP_FILE`, `HAIKU_SAFE_TOKENS`, `FIRST_RUN_MAX_ENTRIES`
- `REGRESSING_STATE_FILE`: regressing-state.json (v19.23.0)

### scripts/memory-rotation.js
Token-based rotation logic:
- `checkAndRotate()`: Check threshold, archive if needed

### scripts/search.js
Multi-layer search:
- `searchMemory()`: Search across L1/L2/L3

### scripts/load-memory.js
Session start loader:
- Load hierarchical memory files
- Restore the selected task when its sources are current
- Otherwise load the archived summary and rolling logbook tail
- Sync existing `CLAUDE.md` managed rules block when it differs (`core/claude-md-rules.js`); on compaction (`source: "compact"`), clear the session's loaded-skills record (`clearLoadedSkills`) and run `core/post-compact-effects.js` (Claude `MEMORY.md` warning write removed in v21.203.0)

### scripts/inject-rules.js
UserPromptSubmit hook (v21.203.0: turn state and runtime anchors only — behavioral rules live solely in `scripts/core/rules-text.js` synced into `CLAUDE.md`, and Codex delegation guidance lives in `skills/codex-delegation/SKILL.md`):
- Inject runtime anchors (`Node.js Path`, `Project Root Anchor`, `Timezone` via `core/first-turn-context.js`) and changing turn state via `additionalContext` (no per-turn rules checklist copy)
- Resolve the active task by ID, file or name and send its current evidence once per session until it changes. Fall back to keyword snippets on an incomplete lookup.
- `RULES` (in `core/rules-text.js`, synced to `CLAUDE.md` / `AGENTS.md` / `GEMINI.md`): consolidates **Asking & Human Oversight** (replacing the standalone `UNDERSTANDING-FIRST` section), four-slot **Simple Communication**, direct-use **VERIFICATION**, `"Before every answer and handover"` self-check (referenced by `best-answer.js`, whose Stop question asks for corrections only and one closing sentence), commit rules, and heartbeat/skill rules
- Prompt-aware memory snippets deduplicated once per session (`session-state/<key>/injected-snippets.json`, v21.205.0; legacy `rulesInjectionFrequency` removed)
- Auto-sync rules to `CLAUDE.md` via `syncClaudeMdRules()` (marker-based; every execution prompt, and SessionStart through `load-memory.js`, when it differs; v21.155.0). Codex and agy `SessionStart` adapters judge their own instruction files (`AGENTS.md` / `GEMINI.md`), sync the managed block on first start, and append `RULES` outside the 9,500-char memory budget for that session only (v21.205.0)
- Detect pending delta / rotation → memory notice from `core/memory-notice.js` on the turn's first prompt: before other work on a work request or after a skipped save, otherwise answer first and run it in the same response; summarizers in the background (v21.156.0)
- Detect active regressing session → inject phase-specific reminder (v19.23.0)
- Check ticket statuses for active regressing → inject warning for todo/in-progress tickets (v21.12.0; statuses imported from `core/doc-types.js`)
- Emergency stop keywords (from `core/doc-types.js`) → replace context with concise stop notice

### scripts/path-guard.js
Path guard (v19.31.0; v21.125.0 write-only Bash blocking; v21.203.0 Write/Edit cross-project blocking). The Claude PreToolUse dispatcher calls the same policy; the script also runs alone:
- Bash: block only a write into another project's `.crabshell` — redirects, rm/mv/mkdir/tee, cp/rsync/ln destinations, sed -i, find -delete, xargs rm, tar/curl/dd, powershell/cmd strings, `$(…)`, and interpreter code that writes (`core/shell-writes.js`)
- Write/Edit: block file writes targeting another project's `.crabshell` (v21.203.0)
- Reads of another project's `.crabshell` (Bash, and Read/Grep/Glob via the PostToolUse dispatcher): notice once per session and target project (v21.202.0); `~/.crabshell/config.json` gets none
- Not judged: prose, grep patterns, sed scripts, heredoc text, comments, OS temp folder (incl. Git Bash /tmp), variables the command does not define, relative paths
- Shell variables: $CLAUDE_PROJECT_DIR, $PROJECT_DIR, $HOME, $USERPROFILE, ~, and variables assigned in the same command are resolved; Git Bash /c/… paths and doubled backslashes are normalized; Windows folder names match without case
- Block Edit on `memory/logbook.md` (append-only) and Write shrink of it (v20.6.0), directing writes through `scripts/append-memory.js` (v21.203.0; direct skill-flag write block removed with the skill flag)
- Fail-open on parse errors

### scripts/web-guard.js
PreToolUse WebFetch/WebSearch guard (v21.114.0, I084 — built-in tools summarize pages via a small model, "lossy by design" per Anthropic docs; v21.203.0 ordered `searchOrder` ladder):
- WebFetch: block (exit 2) with a URL-substituted raw-fetch ladder — `trafilatura -u <url> --markdown --links` → `curl -fsSL https://r.jina.ai/<url>` (keyless, JS pages) → plain `curl` (raw). Fallbacks require no API key, so blocking is always safe
- WebSearch: enforces an ordered search ladder configured via `searchOrder` in `.crabshell/memory/config.json` (default: `["exa", "tavily", "gemini", "gpt"]`, followed by built-in `WebSearch` as a last resort; when `searchOrder` is unset and `searchTools` is set, MCP steps follow `searchTools` order and exclusion, v21.205.0). MCP steps scan `~/.claude.json` mcpServers (incl. per-project entries), project `.mcp.json`, and enabled plugins' servers (`plugin:<plugin>:<server>`) and group matching servers into one step (`exa` and `plugin:exa:exa` count as one `exa` step). Command steps (`gemini` = `agy --print` / `-p`, `gpt` = `codex --search exec`) are detected from this turn's `Bash`/`PowerShell` and Code Mode REPL virtual shell calls (`core/transcript.js` `currentTurn`), ignoring comments, heredocs, and quoted data. Unavailable MCP servers or uninstalled CLIs (checked via filesystem without spawning subprocesses) are skipped; block messages list remaining untried steps in order with command examples; once all available steps are tried (or none exist), WebSearch is allowed with a last-resort snippet warning
- Modes via `webGuard` in `.crabshell/memory/config.json`: `block` (default) / `warn` / `off`
- URL sanitization before embedding in suggested commands (strips quotes/backticks/whitespace)
- CRABSHELL_BACKGROUND bypass + fail-open on all errors (exit 0)

### scripts/core/path-policy.js and scripts/adapters/codex/
- `path-policy.js` contains the host-neutral path decisions shared with the existing Claude wrapper
- `adapters/codex/pre-tool-use.js` normalizes the native Codex `PreToolUse` payload and emits `hookSpecificOutput.permissionDecision="deny"`
- Malformed/unsupported events fail open, and each launcher catches adapter-load or rejected-`main()` failures; the Codex hook config contains synchronous Stop handling but no async, automatic SessionEnd memory or verifier handlers
- `codex-app-server.js` provides the JSON-RPC client used by doctor to query Codex's own plugin/skill/hook interpretation

### scripts/run-orchestration-corpus.js
- `run-orchestration-corpus.js` launches disposable baseline/current Codex conversations, changes a named reference value, observes the actual JSONL command event for a false-done fixture, and hashes the fixture workspace before/after

### scripts/codex-doctor.js
- Uses `codex features list` plus app-server `plugin/list`, `skills/list`, and `hooks/list`; there is no hardcoded CLI version compatibility map
- Reports plugin source, materialized cache, hook source/hash/trust, bundled skills, writable plugin-data path, and a native deny-contract probe
- Separates the active consumer project from the installed plugin root so the bundled status skill works outside the plugin source checkout

### scripts/log-guard.js
PreToolUse ticket status check (v21.4.0; narrowed v21.131.0):
- Trigger: Write|Edit on a document INDEX.md that changes a ticket's status to done or verified; rows are read with `core/index-rows.js` (bare or wikilinked IDs)
- done needs Execution Results filled; verified needs every result section (Execution Results, Verification Results, Intent Fidelity since v21.135.0, Final Verification, Orchestrator Evaluation) filled — a section is unfinished while it holds only `(placeholder`/`(pending)` and empty sub-headings
- Reads the document the row links to (a draft sharing the ID prefix is not mistaken for it)
- Since v21.200.0 a ticket under a discussion whose Plan lists skills (`**Skills:**`, read by `core/plan-entry.js` `planSkills`) needs, per skill, a `Result:` line in `## Skill Use` before done and a last `Check:` line ending `→ match` before verified; tickets of discussions without the line are not checked
- Since v21.214.0 a ticket with numbered criteria (`AC1:`) needs, before verified, a pass or left line per criterion in Verification Results, each left line and partial/departed Intent Fidelity row naming who takes it (an existing ticket ID, `user: <decision>, <date>`, or in regressing `next cycle`), Intent Fidelity as a table and no empty Final Verification sub-heading; status changes are read with `core/index-rows.js` `indexStatusChanges` (an edit of part of a row is applied to the file); also wired in the Codex and agy PreToolUse adapters
- Plans, discussions, investigations and hotfixes are not checked; the work-log length rule and the previous-cycle check were removed in v21.131.0
- Fail-open on parse errors (user experience protection)

### scripts/extract-delta.js
L1 delta extraction:
- `extractDelta()`: Extract changes since last logbook.md update (CLI: `extract-delta.js extract`; legacy `mark-appended`/`mark-updated`/`cleanup` removed v21.205.0 — prepared jobs finalize through `append-memory.js --finalize-delta`)
- Rereads only the part of a session's L1 after the prefix its last save covered (`sessionDelta.<key>.committedL1` = {file, offset, sha1, ts}; another file, a changed prefix or an earlier baseline reads from the start, v21.191.0)

### scripts/refine-raw.js
L1 generation:
- `refineRaw()`: Async raw.jsonl to l1.jsonl conversion
- `refineRawSync(inputPath, outputPath, startOffset)`: Sync version with optional byte offset for incremental reads
- Line kinds (v21.191.0): `user` (the person's text, and a message typed while a turn ran: a `queued_command` attachment, timed just after the latest line before it with its typed time in `typedAt`), `assistant`, `tool` (a Skill call keeps `skill`; a call with a description keeps it as `desc`, v21.191.2; a call with no input makes no line), `notice` (a user entry another sender started, such as a task notification: `kind` and its first worded text); compact summaries and meta text (`core/user-words.js` `hidden`) are left out

## Memory Hierarchy (v13.0.0)

| Layer | File | Description |
|-------|------|-------------|
| L1 | `sessions/*.l1.jsonl` | Raw session transcripts |
| L2 | `logbook.md` | Active rolling memory (auto-rotates at 23,750 tokens) |
| L2 | `logbook_*.md` | Archived memory files |
| L3 | `*.summary.json` | Haiku-generated JSON summaries |

## Hook Flow

```
1. SessionStart
   └─> load-memory.js (Claude) / adapters/{codex,agy}/session-start.js
       ├─> Load project files and selected task or fallback memory
       └─> Sync CLAUDE.md managed block on Claude when it differs; Codex/agy judge AGENTS.md/GEMINI.md, sync the managed block on first start, and append RULES outside the 9,500-char memory budget when missing or stale (v21.205.0)

2. UserPromptSubmit (every prompt)
   └─> inject-rules.js
       ├─> Inject runtime anchors and turn state via additionalContext (no per-turn rules copy, v21.203.0)
       ├─> Select task evidence or fall back to logbook snippets
       ├─> Check for pending delta (delta_temp.txt exists)
       │   └─> If yes, on the turn's first prompt: memory notice → Claude runs memory-delta (first on a work request or after a skipped save, else after answering; background summarizers; v21.156.0)
       ├─> Check for pending rotation (summaryGenerated: false)
       │   └─> If yes, on the turn's first prompt: memory notice → Claude runs memory-rotate (same timing as memory-delta)
       ├─> Check for active regressing session (regressing-state.json)
       │   └─> If yes: Inject phase-specific reminder (planning/ticketing → MANDATORY SKILL TOOL CALL)
       └─> Output indicator: [rules injected], [rules + delta pending], [rules + rotation pending]

3. PreToolUse (every tool except Read|Grep|Glob) — one process: adapters/claude/pre-tool-use.js (v21.125.0)
   Each guard in its own try/catch; stdout redirected to stderr while they run; one JSON object out (deny = exit 0 + permissionDecision "deny")
   ├─> path-guard (shell calls & file writes) — block Bash and Write/Edit writes into another project's .crabshell (v21.203.0); notice reads once per session and target project (v21.202.0); logbook Edit/shrink block directing to scripts/append-memory.js
   ├─> web-guard (WebFetch|WebSearch) — raw-source enforcement (v21.114.0) + ordered searchOrder (exa → tavily → gemini → gpt → WebSearch, v21.203.0)
   ├─> regressing-guard (file writes) — block direct plan/ticket writes during active regressing (includes ID in args; points discussion cycles to discussing)
   ├─> docs-guard (file writes) — content-only checks (skill-first gate removed v21.203.0): new discussion tickets need Plan, Implementation Details, Reader Structure, design/Skills lines (combined reason); investigations require ## Constraints on incoming Write/Edit content (v21.205.0); regressing discussions stay append-only in ## Discussion Log for both Edit and Write; closing a discussion needs its Closing Check, new D tickets need numbered criteria (v21.214.0)
   ├─> log-guard (file writes) — block a ticket marked done/verified while its result sections are still template text, or a planned skill has no Result (done) or no passing Check (verified), combined into one reason (v21.202.0); a numbered ticket is verified only with a record per criterion (v21.214.0)
   └─> doc-watchdog gate (file writes) — soft notice once per un-reset stretch (warnedAt, v21.202.0) when in-project code edits >= 5 without a D/P/T doc update during regressing (skips subagent `agent_id` payloads since v21.201.0)
   (pressure-guard unwired v21.113.0 — I083 R4/R5, deleted v21.130.0; sycophancy-guard restored for file writes v21.166.0, removed v21.180.0; check-watching guards and commit reminder removed v21.193.0; user-quote-guard deleted v21.206.0; Read|Grep|Glob have no PreToolUse hook since v21.125.0)

3.5. Stop
   └─> completion-controller.js (single Stop owner, v21.107.0)
       ├─> decideStop — blocks stop on execution-authorized turns while a D/P/T workflow (incl. regressing-state.json) is active (read-only worklog/ W excluded v21.203.0; parent check-evidence gate removed v21.193.0)
       └─> validators in the same process: doc-watchdog stopReason (sycophancy-guard removed v21.180.0); scope validator remains deleted
       └─> then best-answer stopStep (v21.178.0; user-started turns only, v21.192.0; references CLAUDE.md "Before every answer" rule, v21.203.0)
   Note: regressing continuation is goal-driven from v21.110.0 — the regressing skill emits a `/goal` handoff (host goal mode: Claude Code 2.1.139+, Codex CLI 0.128.0+).

4. PostToolUse (.*) and PostToolUseFailure (every tool except Read|Grep|Glob) — one process: adapters/claude/post-tool-use.js (v21.125.0)
   ├─> counter check (skips subagent `agent_id` payloads since v21.201.0 and `saveCountSkipTools`, default `["Poll"]`, since v21.205.0; default interval 30)
   │   ├─> Detect regressing skill calls → auto-advance phase, record the calling session as owner
   │   ├─> Increment this session's counter (no shared lock)
   │   └─> At this session's threshold (memory-index lock): checkAndRotate() → update this session's L1 from its own position → extractDelta(key) → "session=<key>" block in delta_temp.txt
   ├─> completion-controller (interrupted calls) — suspend active work on interruption
   ├─> doc-watchdog record (file writes) — track in-project code edits (any file outside .git/ and .crabshell/) and D/P/T doc edits (skips subagent `agent_id` payloads since v21.201.0)
   ├─> rule-source-notice (file writes) — notice when rules are added to rule files or [Project] lines (v21.189.0; Claude auto-memory branch removed v21.203.0)
   ├─> special-case-record (file writes) — queue one-case edit candidates (core/special-case-notice, v21.213.0)
   ├─> skills-loaded-record (Skill, a subagent's Read of a SKILL.md) — record loaded skills in session state via core/skill-flag.noteSkillLoaded, a subagent's in skills-loaded-agent-<id> (skill-tracker.js deleted v21.203.0; renamed v21.213.0; subagents and SKILL.md reads v21.213.2)
   ├─> skill-check record (Skill) — the skill opened in this prompt, for the batch check (v21.184.0)
   ├─> path notice (non-write, non-shell calls) — reading another project's .crabshell (once per session and target project since v21.202.0)
   └─> home-path-notice (shell calls) — after a successful git commit, name added lines holding the home folder path (v21.186.0)
   PostToolUseFailure runs only completion-controller (interrupted calls).

4.5. PostToolBatch — one process: adapters/claude/post-tool-batch.js (v21.184.0)
   ├─> skill-check — the prompt's first batch, main agent, no skill opened in the prompt → one reminder (additionalContext)
   └─> special-case-notice — the queued one-case edits, one line per prompt (additionalContext, v21.213.0)
   UserPromptExpansion → adapters/claude/prompt-expansion.js records a typed /command for the same check

5-6. Compaction — no Claude PreCompact/PostCompact hooks since v21.125.0 (their output reaches no model)
   └─> SessionStart source "compact" → load-memory.js (clearLoadedSkills) → core/post-compact-effects.js (compaction log)
   Codex keeps adapters/codex/pre-compact.js and post-compact.js.

7. SubagentStart (v21.21.0)
   └─> subagent-context.js — inject project concept, worker contract + SUBAGENT_CHECKLIST (from WORKER_RULE_LINES), and active task scope (## Constraints / ## Scope) into sub-agents (Model Routing table injection removed v21.203.0)

8. SessionEnd
   └─> counter.js final
       ├─> updateSessionL1 — refine only what was written since the last save (one lock hold, up to 800 ms wait)
       ├─> pruneOldL1({ keep: this session's L1 }) — delete other L1 files >30 days old
       ├─> extractDelta(sid8) for remaining content
       └─> Record this session's read position at transcript end; remove its counter
```

## Version History

| Version | Key Changes |
|---------|-------------|
| 21.226.0 | D229 compresses `core/rules-text.js` `RULES` (-43.8%, 7,744c) and `WORKER_RULE_LINES` (10→4 core rules), `shared-context.js` fixed worker context (-52.4%, 2,582c), and skill `description` metadata (-33.2%); integrates I121 anti-misuse design principles into `RULE_CODE`, `core/plan-entry.js`, and `discussing` skills; unifies `core/plan-entry.js` last-match field/skill parsing; adds lexical PowerShell here-string & `$()` analysis in `core/shell-writes.js`; tightens `core/work-gate.js` sibling-file matching while exempting subagents from skill-reopen loops; defaults `best-answer.js` to `mode: "tools-only"` with `promptId`-grouped `scanBackward`; skips subagents in `rule-source-notice.js`; unwires `skill-check` and `regressing-guard` in Claude adapters; adds `agy` `source === "MODEL"` transcript attribution (`transcript-utils.js`), `Stop` model propagation (`adapters/agy/hook-contract.js`), and queued `PreInvocation` advisory delivery (`adapters/agy/{pre-tool-use,pre-invocation}.js`). |
| 21.225.1 | D228 hardens `core/host-sync.js` (scoped `--marketplace` Codex listing avoiding 45s timeouts, `agy` backup/rollback, cross-manifest consistency, lock-recheck, `noticeResults`, `local-marketplace` pre-refresh, strict dangling link checks), `sync-hosts.js` (`partial` exit 1), `install-codex.js` (lock-first, native-first, downgrade/third-party protection), `install-agy.js` (`--force`, downgrade/version check, rollback), `core/turn-state.js` (6-field snapshot upgrade), `core/project-memory.js` (partial rendered lines + omitted-`Now` target recovery), and `core/memory-context.js` (oversized `notices` cap). |
| 21.225.0 | D227 adds cross-host automatic plugin sync (`core/host-sync.js`, `scripts/sync-hosts.js`, `HOST_SYNC_STALE_MS` in `core/limits.js`, `SessionStart` wiring across Claude/Codex/agy, `skills/sync-hosts/` 26th Claude/agy skill, `codex-skills/sync-hosts/scripts/sync-hosts.js` 19th Codex skill, native Codex refresh in `install-codex.js`, pre-uninstall JSON/self-install checks in `install-agy.js`, `_test-host-sync.js`, and `codex-skills` command validation in `_test-doc-commands.js`) and fixes all 6 D226 goal edge cases (`core/project-memory.js`, `core/memory-context.js`, `core/compaction-context.js`, `core/turn-state.js`, `inject-rules.js`). |
| 21.224.0 | D226 adds single-source `## Goal` parsing/rendering and document `Goal:` inheritance in `core/project-memory.js`, connects confirmed goals across Claude/Codex/agy `SessionStart`/compaction/`SubagentStart`/`UserPromptSubmit` diffs, `codex-memory.js`, and `progress.js`/`core/progress-view.js`, removes mechanical goal char caps beyond host limits, adds `--goal` to `codex-docs.js`, updates D/T/H/I + `setup-project` skills (plus new `codex-skills/setup-project`, 18 Codex skills total), and adds `_test-project-goal.js` and `_test-goal-hooks.js`. |
| 21.223.0 | D225 updates the shared rules, worker instructions, planning and verification skills, and tests for delivery to parent and worker contexts. |
| 21.222.1 | D224 updates the Codex discussing, ticketing and planning skills. The document launcher test runs discussing and ticketing in sequence and checks the parent ID. |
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
| 21.205.0 | D209: `core/claude-md-rules.js`, `core/rules-text.js`, `adapters/{codex,agy}/session-start.js`, `hooks/codex-hooks.json` (`additionalContextLimit: 5000`), `core/memory-context.js` (`extraContext`), `docs-guard.js` (incoming-content investigation Constraints); `core/memory-usage.js`, `clean-memory.js`, `counter.js` (`saveCountSkipTools`, `.l1.jsonl`/`.raw.jsonl` bundling, removed 7 uncalled subcommands), `core/delta-transaction.js`, `clean-claude.js`; `inject-rules.js` (once-per-session snippets, removed `rulesInjectionFrequency`), `core/session-intent.js`, `adapters/agy/{stop,post-tool-use,hook-contract}.js`, `core/agy-transcript.js`, `core/tool-shape.js`, `core/path-policy.js` (Codex `apply_patch` `logbook.md`), `constants.js` + `core/session-state.js` (`SESSION_KEY_LENGTH: 12`), `web-guard.js` (`searchTools` precedence), `.crabshell/guard-record.json`; deleted `scripts/legacy-migration.js` and `scripts/core/host-tool-result.js`, removed dead exports/markers (`workflow-context.js`, `project-memory.js`, `memory-budgets.js`, `extract-delta.js`, `home-path-notice.js`, `utils.js`, `state-lock.js`, `codex/hook-contract.js`), updated `init.js`, `codex-memory.js`, `core/doc-types.js`, `codex-docs.js`, `lint-obsidian.js`, skills, docs, and added `_test-d209-t003.js` and `_test-agy-adapters.js`. |
| 21.204.0 | D208: new `scripts/core/memory-usage.js`, `scripts/clean-memory.js`, `skills/clean-memory/SKILL.md`, `scripts/_test-clean-memory.js`; deleted `skills/clear-memory/SKILL.md`; updated `scripts/init.js`, `README.md`, `USER-MANUAL.md`, `ARCHITECTURE.md`, `STRUCTURE.md`, `CHANGELOG.md`, and the four plugin manifests. |
| 21.203.0 | D207: `core/rules-text.js` (single rule source, `WORKER_RULE_LINES`, `hasCurrentRulesBlock`, `sessionStartRulesNotice`); `CLAUDE.md`; `core/first-turn-context.js`, `inject-rules.js`, `shared-context.js`, `core/subagent-context.js`, `best-answer.js`, `codex-doctor.js` (turn-state-only prompt injection; `skills/codex-delegation/SKILL.md`); `adapters/{codex,agy}/session-start.js` (once-per-session rules injection when missing/stale); `rule-source-notice.js`, `core/execution-lifecycle.js` (auto-memory channels removed); new `core/claude-backup.js`, `clean-claude.js`, `clear-claude-memory.js`, `skills/{clean-claude,clear-claude-memory}/SKILL.md`; `web-guard.js`, `core/transcript.js` (ordered `searchOrder` `exa → tavily → gemini → gpt → WebSearch`); `docs-guard.js`, `core/skill-flag.js`, deleted `skill-tracker.js`, `constants.js`, `core/limits.js`, `adapters/{claude,agy}/post-tool-use.js` (skill-first write gate removed; E7 Edit/Write regressing discussion guard); `core/path-policy.js` (Write/Edit cross-project `.crabshell/` block, `append-memory.js` hint); `core/doc-types.js`, `regressing-guard.js`, `core/workflow-context.js`, `codex-docs.js` (D/T/I/K creation only), `skills/`, `codex-skills/`, `claude-agents/`, plugin manifests; new `_test-clean-claude.js`, `_test-clear-claude-memory.js`, `_test-d207-contracts.js` + 33 updated test suites. |
| 21.202.0 | D206: `shared-context.js` (`WORKER_PROMPT_CONTRACT` parent handoff for image looks); `skills/verifying/SKILL.md` (one-script sound measurements, combined sheet only on doubt); `doc-watchdog.js` (`warnedAt` once-per-stretch notice, batch wording); `core/plan-entry.js` (`planProblem` combined missing Reader Structure + design lines); `log-guard.js` (combined unfinished sections + skill use reason); `core/path-policy.js` (once-per-session-and-project read advisory, Claude + Codex); 12 skill files (regressing, hotfix, ticketing, ticket-template, investigating, memory-rotate, status, setup-project, finding-dead-code + Codex copies); `_test-doc-watchdog.js`, `_test-plan-first-guards.js`, `_test-log-guard.js`, `_test-path-guard.js`, `_test-codex-hook-contract.js`; `.crabshell/guard-record.json`. |
| 21.201.0 | D205: `shared-context.js` (`- Batch:` shared checklist line, `WORKER_PROMPT_CONTRACT` batching sentence), `skills/verifying/SKILL.md` (batched App/Game runs, combined-sheet image checks, fix-together loop), `core/rules-text.js` + `CLAUDE.md` (batched VERIFICATION fix wording), `skills/ticketing/references/ticket-template.md` (batched brief line), `counter.js` (`DEFAULT_INTERVAL` 15→30, skip `agent_id`), `doc-watchdog.js` (`recordEdit`/`gateEdit` skip `agent_id`), `_test-counter.js`, `_test-doc-watchdog.js`. |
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
| 21.193.0 | `core/rules-text.js`, `CLAUDE.md`, `shared-context.js`, `core/first-turn-context.js`, `inject-rules.js` (`DELEGATION_REMINDER`); `skills/verifying/SKILL.md` rewritten (direct-use); deleted `skills/verifying/{references,scripts}/**`, `.crabshell/verification/**`, `scripts/build-released-launchers.js`, `scripts/testlib/runner-project.js`, runner tests; `core/completion-control.js`, `completion-controller.js`, `subagent-context.js`, `hooks/hooks.json`, `hooks/codex-hooks.json` (`SubagentStop` and parent check-evidence gate removed); deleted `verification-sequence.js`, `core/{rerun-guard,overlap-guard,resource-guard,pending-inputs,commit-reminder,runner-sync,command-observation,check-history,project-state,manifest-cache,declaration-guidance,overlap-text}.js`; `isGitCommit`/`isToolFailure` moved to `core/tool-shape.js`; `doc-watchdog.js`; `core/{dispatch,limits,memory-budgets}.js`; `skills/status/SKILL.md`; `codex-skills/{ticketing,regressing}/SKILL.md`; `.crabshell/guard-record.json` (D199) |
| 21.192.0 | `core/rules-text.js`, `shared-context.js` (`NON_USER_CHECKLIST`, `workerOnly`/`userTypedOnly`), `core/first-turn-context.js`, `inject-rules.js` (`isUserTypedPrompt`, `DELEGATION_REMINDER`), `best-answer.js` (`isUserStartedTurn`), `core/declaration-guidance.js`, `core/commit-reminder.js`, `core/completion-control.js` (`noteSubagentStart`, `subagentStarts`, Stop failure message), `subagent-context.js`, runner `main.js`; `skills/ticketing/references/ticket-template.md`, `skills/verifying/SKILL.md`, `skills/verifying/references/runner-reuse-output.md`, `skills/regressing/references/cycle-verification.md`; `CLAUDE.md`; tests `_test-best-answer.js`, `_test-inject-rules.js`, `_test-shared-context.js`, `_test-rule-wording.js`, `_test-declaration-guidance.js`, `_test-cross-runtime-parent-completion.js` and runner tests |
| 21.191.3 | runner `ignored.js` (ignored files, per-folder name hashes `listings`, `checkIgnore`, `learn`, `keepFile`/`keepFolder`), `snapshot.js` (`walk` skips files, `listUnder`, left-out paths are not changes, restat learns new ignored files), `project-state.js` (`declaredReads`, `ignoredFor`), `main.js` and `select.js` (`listUnder`), `manifest.js` (discovery copies `exclusive: false`); tests `_test-runner-ignored-folders.js`, `_test-overlap-resources.js` |
| 21.191.2 | `refine-raw.js` (`processToolUse` keeps `desc`, no line for a call without input; `noticeText` leaves out `NOTICE_HOST_ELEMENTS`), `extract-delta.js` (`desc` in tool lines), `_test-refine-raw-sources.js` |
| 21.191.1 | `refine-raw.js` (`latestTs` reads more of the L1 end until it holds a whole line; read only when a mid-turn message is appended), `_test-refine-raw-sources.js` |
| 21.191.0 | `refine-raw.js` (hidden entries out, `notice` lines, queued messages, skill names), `extract-delta.js` (`committedL1` skip, `readSessionL1`), `counter.js`, `core/file-lock.js`, `subagent-context.js`, `core/subagent-context.js` (`isPluginAgent`), `core/completion-control.js`, `core/user-words.js` (`hidden` export); `inject-rules.js`, `core/turn-state.js` (`filterRepeatedSections`); `verification-sequence.js`, `adapters/claude/post-tool-use.js`, `doc-watchdog.js`; new `core/manifest-cache.js`, `core/dispatch.js` (`oneHookCall`), `core/command-observation.js`, `overlap-guard.js`, `resource-guard.js`, `pending-inputs.js`, `declaration-guidance.js`, `project-state.js`, `overlap-text.js`, Claude and Codex PreToolUse adapters; new tests `_test-refine-raw-sources.js`, `_test-extract-delta-skip.js`, `_test-plugin-agents.js`, `_test-inject-per-turn.js`, `_test-post-tool-hot-path.js`, `_test-hook-manifest-cache.js`; fixtures `hook-payloads/refine-raw/`, `hook-payloads/subagent/` |
| 21.190.0 | `core/user-words.js` (`findUserQuotes`, new sources, index `user-words-index`), `core/user-quote.js` (quote pairs, written forms, order within one message, table and bold lines, one time budget per call), `rule-source-notice.js` (word for word, source note); skills discussing, investigating; codex-skills investigating; new test `_test-user-words.js` and fixture `hook-payloads/user-words/claude-transcript-new-sources.json`; tests `_test-user-quote-guard.js`, `_test-rule-source-notice.js` |
| 21.189.0 | `core/rules-text.js` (Scope Preservation, Common Sense), `shared-context.js` (checklist line, worker contract), `best-answer.js` (item 6); new `core/user-words.js`, `core/user-quote.js`, `core/claude-config-dir.js`, `rule-source-notice.js` and fixture `hook-payloads/user-words/claude-transcript-human-words.json`; `adapters/claude/pre-tool-use.js` (`user-quote-guard`), `adapters/claude/post-tool-use.js` (`rule-source-notice`); `core/prompt-origin.js` (exports, `SUGGESTION_SOURCE`), `core/doc-lookup.js` (.md files only), `core/project-memory.js` (`readableProjectMemoryPath`), `core/execution-lifecycle.js`, `core/session-intent.js`, `web-guard.js` (configuration folder); skills discussing, investigating; tests `_test-user-quote-guard.js`, `_test-rule-source-notice.js` (new), `_test-best-answer.js`, `_test-rule-wording.js` |
| 21.188.1 | `core/execution-lifecycle.js` (no MEMORY.md creation, earlier block replaced), `_test-claude-memory-warning.js` (new), `_test-claude-lifecycle-preservation.js`, `_test-claude-native-install.js` |
| 21.188.0 | `core/prompt-origin.js` and fixture `hook-payloads/skill-check/claude-transcript-prompt-origins.json` (new); `best-answer.js`, `skill-check.js`, `core/commit-reminder.js`, `core/project-state.js`, runner `project-state.js`, `core/memory-notice.js`, `core/skill-flag.js`, `skill-tracker.js`, `load-memory.js`, `core/first-turn-context.js`, `core/memory-context.js`, `docs-guard.js`, `core/rules-text.js`, `shared-context.js`, `inject-rules.js`, `core/plan-entry.js`; skills discussing, investigating, setup-project, memory-delta, memory-rotate, ticket template, regressing cycle-verification; codex-skills discussing, investigating, ticketing, regressing |
| 21.187.1 | `core/completion-control.js` (`isExecutionAuthorized` refuses subagent tool events); test `_test-cross-runtime-parent-completion.js` |
| 21.187.0 | `best-answer.js` (`questionFor`, `bestAnswer.language`); `core/regressing-reminder.js` removed with its import and re-export in `inject-rules.js`; tests `_test-best-answer.js`, `_test-inject-rules.js`, `_test-regressing-stale.js` |
| 21.186.0 | `home-path-notice.js`, `_test-home-path-notice.js` (new); `verification-sequence.js`, `adapters/claude/post-tool-use.js`, `core/memory-context.js`, `shared-context.js`, `core/subagent-context.js`, `core/rules-text.js`, `init.js`; skills `clear-memory`, `setup-project`, `verifying`; tests `_test-memory-loading.js`, `_test-session-isolation.js`, `_test-subagent-context.js`, `_test-cross-runtime-subagent-context.js`, `_test-shared-context.js`, `_test-rule-wording.js` |
| 21.185.0 | runner `checked-names.js`, `dropped-checks.js` (new), `main.js`, `store.js`, `select.js`, `routine.js`, `settings.js`, `output.js`; `scripts/core/cut.js`, `core/state-file.js`, `core/guards-off.js`, `core/experiment-*.js`, `scripts/guard-experiment.js`, `scripts/fixtures/guard-experiments/` (new); memory path (`refine-raw.js`, `extract-delta.js`, `core/memory-context.js`, `core/recovery-context.js`, `inject-rules.js`, `core/project-memory.js`, `codex-memory.js`, `memory-rotation.js`, `legacy-migration.js`, `core/memory-budgets.js`, `core/memory-index-file.js`); state readers (`utils.js` `writeJson`, `core/completion-control.js`, `best-answer.js`, `core/execution-lifecycle.js`, `verification-sequence.js`, `core/declaration-guidance.js`); `core/dispatch.js`, `completion-controller.js`, `load-memory.js`, `adapters/codex/session-start.js`, `guard-record.js`, `core/guard-fires.js`; tests `_test-runner-dropped-checks.js`, `_test-cut-markers.js`, `_test-state-files.js`, `_test-guard-experiment.js`, `_test-doc-commands.js`, `_test-runner-committed.js`, `_test-runner-coverage.js`, `testlib/runner-project.js` (new), `_test-runner-reuse.js` (split) |
| 21.184.0 | `scripts/skill-check.js`, `scripts/adapters/claude/post-tool-batch.js`, `scripts/adapters/claude/prompt-expansion.js` (new); `scripts/adapters/claude/post-tool-use.js`, `hooks/hooks.json`, `scripts/best-answer.js` QUESTION item 5, `scripts/guard-record.js`; tests `_test-skill-check.js` (new, fixtures `scripts/fixtures/hook-payloads/skill-check/`), `_test-hook-wiring-cost.js` W6 |
| 21.183.2 | `scripts/core/file-lock.js`, `scripts/core/state-lock.js`; tests `_test-multisession-memory.js` (M17–M22), `_test-native-result-evidence.js` |
| 21.183.1 | `scripts/best-answer.js` QUESTION item 4, `scripts/shared-context.js` checklist ad hoc definition; test `_test-rule-wording.js` W7 |
| 21.183.0 | `scripts/best-answer.js` QUESTION: fourth check "ad hoc?" |
| 21.182.0 | runner `broken-reports.js` (new), `used-report.js` `problem`/`problemReason`, `main.js`, `output.js`, `store.js` `writeMap` returns the records it wrote; test `_test-runner-policy.js` P21/P22 |
| 21.181.2 | `scripts/best-answer.js` QUESTION: "Answer each yes or no." dropped |
| 21.181.1 | `scripts/best-answer.js` QUESTION: all three checks are fine when answered no |
| 21.181.0 | `scripts/best-answer.js` QUESTION: three yes/no checks, then a concise summary |
| 21.180.1 | `scripts/shared-context.js`, `scripts/core/rules-text.js`, `CLAUDE.md`: concise defined as a plain summary of the point; chat check report in plain words |
| 21.180.0 | `scripts/best-answer.js`, `scripts/completion-controller.js`, `scripts/adapters/claude/pre-tool-use.js`, `scripts/init.js`; removed `scripts/sycophancy-guard.js`, `scripts/_test-sycophancy-guard.js`; tests `_test-best-answer.js`, `_test-guard-fires.js`, `_test-guard-record.js` |
| 21.179.0 | `scripts/core/guard-fires.js`, `scripts/guard-record.js` (new); `scripts/core/dispatch.js`, `scripts/adapters/claude/dispatch.js`, `scripts/adapters/claude/pre-tool-use.js`, `scripts/adapters/claude/post-tool-use.js`, `scripts/adapters/codex/pre-tool-use.js`, `scripts/completion-controller.js`, `scripts/transcript-utils.js`; `.crabshell/guard-record.json`; tests `_test-guard-fires.js`, `_test-guard-record.js` |
| 21.178.2 | `scripts/best-answer.js`, `scripts/completion-controller.js`, `scripts/shared-context.js`; tests `_test-best-answer.js`, `_test-rule-wording.js` |
| 21.178.1 | `scripts/best-answer.js`; test `_test-best-answer.js` |
| 21.178.0 | `scripts/best-answer.js` (new), `scripts/completion-controller.js`; test `_test-best-answer.js` |
| 21.177.3 | skill `skills/verifying/SKILL.md`; reference `skills/verifying/references/check-cost.md`; `USER-MANUAL.md` |
| 21.177.2 | runner `run-record.js`, `main.js`, `manifest.js`; tests `_test-runner-overlap.js`, `_test-overlap-resources.js`; references `manifest-entries.md`, `runner-reuse-output.md` |
| 21.177.1 | runner `overlap.js`, `run-record.js`, `resources.js`, `main.js`; `scripts/core/resource-guard.js`, `overlap-guard.js`, `pending-inputs.js`; tests `_test-runner-overlap.js`, `_test-overlap-guard.js`, `_test-overlap-resources.js` |
| 21.177.0 | runner `run-record.js`, `command-match.js`, `resources.js`, `overlap.js`, `store.js`, `main.js`, `select.js`, `schedule.js`, `settings.js`, `manifest.js`; `scripts/core/overlap-guard.js`, `resource-guard.js`, `pending-inputs.js`, `overlap-text.js`, `command-observation.js`, `rerun-guard.js`; adapters; tests `_test-runner-overlap.js`, `_test-overlap-guard.js`, `_test-overlap-resources.js`, `_test-pending-inputs.js`, `_test-command-match.js` |
| 21.176.0 | `scripts/web-guard.js` `signedInServers`/`keyInConfig`/`serverStates`; test `_test-web-guard.js` |
| 21.175.0 | `scripts/core/rules-text.js` Personal data rule; `CLAUDE.md` rules block |
| 21.174.0 | `scripts/web-guard.js` plugin MCP servers; runner `wide-selection.js`, `main.js`, `output.js`, `settings.js`, `select.js` `fromChanges`/`projectReasonKind`; tests `_test-web-guard.js`, `_test-runner-wide-selection.js` |
| 21.173.1 | `skills/verifying/scripts/runner/main.js` run count skips `--failed`; test `_test-runner-policy.js` P12 |
| 21.173.0 | `skills/verifying/scripts/runner/{main,schedule,output,args,select}.js`: no stop at a new failure, `--failed`; tests `_test-runner-any-project.js` Y2–Y9, `_test-runner-policy.js` P6 (jobs 1 and 2), P24b, P36, `_test-runner-reuse.js` covering failure in `--changed`, `_test-runner-trace.js` C9g/C9h |
| 21.172.0 | Pressure removed from `scripts/inject-rules.js`, `counter.js`, `core/execution-lifecycle.js`, `post-compact.js`, `skills/status`; tests `_test-feedback-detection`, `_test-bailout-*`, `_test-strip-reminders` removed; `scripts/web-guard.js` `searchTools`; `skills/setup-project` keeps sections |
| 21.171.0 | Removed `scripts/verify-guard.js`, `scripts/_test-verify-guard.js`, `_test-v020-novel-scope-expansion.js`, `_test-externalization-trap-catalog.js`, `_test-legacy-orchestration-retirement.js`, `prompts/`; `inject-rules.js` reads only the user's text for stop/reset; general wording in `core/rules-text.js`, `web-guard.js`, `regressing-guard.js`, `core/plan-entry.js`, skills |
| 21.170.0 | `scripts/shared-context.js` (four questions before every answer), `skills/verifying/scripts/runner/main.js` (`startMs`/`endMs`/`waitedFor`), `output.js` (empty selection's time), select-by-use ⑩/"First", check-cost, runner-reuse-output |
| 21.169.1 | `skills/verifying/references/select-by-use.md` ⑩ and "First", `check-cost.md`: measure the real run's total time and per-check start-up, waiting and work; list processes from an operating-system log of one real run |
| 21.169.0 | The `setup-rtk` skill is removed (`skills/setup-rtk/`): independent benchmarks (JetBrains, Quesma) found that RTK did not lower the bill, and the skill put RTK on a PATH that Claude Code's shells did not read; the skills tree lists 19 |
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
| 21.144.0 | Structure for the reader: new `structuring` skill; a new discussion ticket needs a `**Reader Structure:**` line; a ticket needs `## Reader Check` before verified; corrections spread to the whole work; an untried result is not reported as done |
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
| 21.123.0 | Native hook capture, result binding/history and locks, Codex failure/Interrupt handling, prepared delta finalization and recovery context. |
| 21.122.0 | Declared verification commands, captured host result distinction, command/edit evidence invalidation, one fingerprint per result, canonical project.md with preserving migration, and seven Codex document launchers. |
| 21.121.0 | feat: D116 — `skills/verifying/scripts/check-pipeline-wiring.js` (discover candidate hops from hooks.json / `[CRABSHELL_*]` tokens / agent frontmatter; check a parent-approved `wiring-contract.json`; `--completeness` fails unclassified hops; `--hooks` fixture for mutation tests) + `_test-check-pipeline-wiring.js` (9 cases). `verifying` SKILL.md: Step 2a optional `arch-explorer:build` map (documentation only) + connection inventory + per-hop structural entries; `/verifying wiring`; Rules 11–12. |
| 21.120.0 | feat: closing-verdict rule in `RULES` + checklist — last paragraph states each item done / in progress / not started + next action (CLI shows the end of long output first). |
| 21.119.0 | feat: `RULES` term clause → decision rule (needed terms only, plain meaning at first use, codenames restated, too-many-terms cutoff); checklist carries "unpacked at first use"; banter restored to directive form with a permission-form negative lock. |
| 21.118.0 | feat: spoken-register clause added to `RULES` Simple Communication and `COMPRESSED_CHECKLIST` — the register (spoken, not report prose) is now injected every turn instead of living as a session promise. One keyword lock per surface; no checker. |
| 21.117.0 | feat: D115 — `RULES` `### VERIFICATION` (4 sentences, 818 chars) and `COMPRESSED_CHECKLIST` (276 chars) now carry the verification method, not just the P/O/G ritual: match method to claim, assert what survives the next release, classify a failure before editing either side. Reaches turns that never invoke the `verifying` skill. Merged from I086's two drafts; mutation-sensitivity excluded from per-turn, pure-directive form chosen (I085 over I086's older-generation mixed-form finding). New assertions run against the hook's emitted `additionalContext`. |
| 21.116.0 | feat: D114/I086 — `skills/verifying/SKILL.md` gains claim-type and value-stability gates before entry authoring, a contract-based worked example replacing the value-copying one, Run-mode Step 2b (classify a failing entry: code defect vs deliberate contract change vs overspecified assertion), and Rules 6 → 10 (match method to claim / never write down a value that changes next release / failing entry means the code is wrong until shown otherwise / discover targets instead of listing them). Skill-only change; no hook, script, or manifest-entry behavior change. Example validated end-to-end against the real runner. |
| 21.115.1 | fix: `RULES` VERIFICATION + `COMPRESSED_CHECKLIST` drop the document routing added in 21.115.0 — chat report is `"M of N passed"` + failures with no table, no passing-item list, no raw observations; nothing about where a table is filed. Two negative test locks added. |
| 21.115.0 | feat: I085 response-format replacement — `RULES` Simple Communication rewritten as a slot contract (`[conclusion] → [evidence] → [critical exception] → [next action]`, keep-vs-cut list, bullets only for 3+ items / max 4 per group, accuracy outranks brevity); VERIFICATION routes the `\| Item \| Prediction \| Observation \| Gap \|` table to the D/P/T/I/H document with `"M of N passed"` + failures in chat; failure reporting limited to blocked tasks. `shared-context.js` COMPRESSED_CHECKLIST synced. Long format replaced rather than deleted — format-specified rules are followed, format-free ones are not. `_test-inject-rules.js` 115/115, `_test-shared-context.js` 17/17. |
| 21.114.0 | feat: I084 web-guard — `web-guard.js` PreToolUse guard on WebFetch/WebSearch (WebFetch always blocked with URL-substituted trafilatura/r.jina.ai/curl redirect; WebSearch blocked only when a search MCP is configured, else warn-through so search never disappears); `webGuard` config modes block/warn/off; `_test-web-guard.js` 14-test suite; investigating SKILL.md Work Agent 1 raw-source ladder. |
| 21.113.2 | fix: H022 — turn-intent "do it" fix; init.js index setup/migration writes lock-guarded + conditional (lost-update race); utils.writeJson per-pid temp + retry; race/classification tests re-anchored and de-flaked. |
| 21.113.1 | feat: RULES Simple Communication style pinned (plain-language unpacking, 비유 금지, 깐족 유머); CLAUDE.md/AGENTS.md synced. |
| 21.113.0 | feat: D113 harness diet phase 2 — COMPRESSED_CHECKLIST 4-bullet rewrite, RULES compression (3,753 chars), RESPONSE_CONTRACT/3-field removal, PRESSURE_L1-L3 removal, pressure/sycophancy guard unwiring from hooks.json, scope/sycophancy removal from completion-controller Stop dispatch, CODEX_DELEGATION execution-turn gating, investigating SKILL.md risk-based delegation; test re-anchoring across 9 suites. |
| 21.112.0 | feat: D113 harness diet phase 1 — `pre-compact.js` active-docs cap (newest 5/type, 4,000-char cap, wikilink-aware status parsing) + project.md/ARCHITECTURE drift fixes + light-workflow retired into hotfix (skills/, codex-skills/, RULES, docs-guard/skill-tracker lists, codex-docs alias, tests 6/7 repointed); W017 stale state closed. |
| 21.111.1 | feat: `RULES` Simple Communication principle extended with a fifth property — `(e) write with a sense of humor`; existing keyword-anchor tests unchanged. |
| 21.111.0 | feat: `CODEX_DELEGATION` block in `inject-rules.js` — Codex delegation guidance appended to every Claude-host UserPromptSubmit context; host-gated (Codex adapter excluded); cross-runtime parity test asserts Claude = Codex + block. |
| 21.110.2 | fix: all nine Codex hook commands now catch adapter-load and rejected-`main()` failures; the hook contract enforces the fail-open wrapper and Windows regressions exercise both failure paths. |
| 21.110.1 | fix: restore intent-independent `봉인해제` / `UNLEASH` handling in shared `inject-rules.js`; persist all pressure counters at zero, preserve read-only ordinary questions, and add `_test-bailout-main.js` behavioral coverage. |
| 21.110.0 | feat: goal-driven regressing continuation — regressing/discussing skills print a `/goal` handoff and require measurable Convergence Criteria (Claude Code 2.1.139+, Codex CLI 0.128.0+); v21.107.0 Stop-consolidation audit (all other wiring preserved, bounded continuation verified live); Hook Flow 3.5 sync. |
| 21.109.0 | feat: non-git file backup rule — overwrite a single `<file>.bak` right before modifying; one backup per file, never accumulate (injected RULES + CLAUDE.md + AGENTS.md regeneration). |
| 21.108.0 | feat: restore the shared `[의도]`/`[이해]`/`[설명]` response ending in the host-neutral first-turn core, with installed-host and mutation regressions for both Claude Code and Codex. |
| 21.107.0 | feat: native Claude/Codex lifecycle parity; shared first-turn, memory, workflow, compaction, subagent, command-observation, completion, and doctor-state cores; Windows/Linux clean-profile matrix; unified mutation verifier; Claude-specific behavior preserved. |
| 21.106.1 | docs: correct current runtime descriptions after the v21.106.0 fixed-count/role/verifier retirement and remove stale Cycle 1/3 transition language. |
| 21.106.0 | feat: D110 Cycle 3 — single-source portable schema-v2 verification runner, independent mutation corpus, structured behavioral guard contract, count-independent parent-owned orchestration, and confirmed retirement of 19 verifier/count/role legacy files. |
| 21.105.0 | feat: D110 Cycle 2 — 8-field parent-owned task contract, five-stage light workflow, risk-based questions/delegation, natural response defaults, presentation-audit retirement, and live Codex A/B orchestration regressions. |
| 21.104.0 | feat: D110 Cycle 1 — native Codex repo marketplace, explicit Codex-only PreToolUse hook, shared path policy, live doctor/status, installed-cache memory wrappers, and clean-profile/spaces/trust-drift regressions; legacy installer retained. |
| 21.103.0 | fix: W028 — `classifyAgent` description-only (prompt keywords caused WA→RA misclassification; observed waCount=1/raCount=9 with 5 real WAs); remove light-workflow single-WA Stop block (absent from SKILL.md; lw is 1:1 WA:RA). Both defects v21.52.0 b4d3933. Tests 18/18 + 22/22 PASS. |
| 21.102.0 | feat: I079 R1 — replace 7-field response skeleton with 3-field caveman-terse version; removed 4 self-check fields; renamed [쉬운 설명]→[설명]; sync tests + verifier prompt + manifest. User-approved. Tests 52/52 PASS. |
| 21.101.0 | fix: I078 Tier-1 source cleanup — restore dead "Unreflected from Last Session" SessionStart section (`load-memory.js` `entry.text`); `verification-sequence.js` now keeps a FAILED test from clearing the git-commit gate; fix `search-docs`/`lint`/`memory-autosave` SKILL doc drift; convert 5 redundant memory/status slash-commands to skill-delegating stubs (drop hardcoded cache path). Tests 52/52 files PASS. |
| 21.100.0 | feat: disable behavior-verifier (감시자) — removed Stop hook entry from hooks.json so the verifier sub-agent is never dispatched (Opus 4.8 model-upgrade audit: recorded verdicts caught only format-marker absences, zero substantive failures; it ran an Opus background agent per turn). Consumer code/script/prompt retained dormant; SKELETON_7FIELD format injection + all other guards unchanged. |
| 21.99.6 | fix: remove Edit→Grep cycle gate from verification-sequence — Gate 1 removed (incomplete detection, deadlock-prone); kept Gate 2 (commit without test); tests 30/30 PASS. |
| 21.99.5 | fix: restore UNDERSTANDING-FIRST gap definition — `inject-rules.js` UNDERSTANDING-FIRST + SKELETON_7FIELD [이해] + `CLAUDE.md` + verifier prompt content rule; `Understanding = gap closed` restored. Tests 6/6 + 5/5 PASS. |
| 21.99.4 | fix: I077/H018 behavior-verifier self-dispatch loop guard — verifier-meta result/status/task-notification echoes exit before pending state write; ordinary task notifications still FIRE. `_test-trigger-model.js` cases 8-10; full regression 52/52 + manifest 35/35 PASS. |
| 21.99.3 | fix: I076/W026 latest release risk cleanup — `hooks/hooks.json` direct `node` launcher for all 26 hooks; `find-node.sh` retained as hardened fallback utility; marketplace metadata version sync; manifest V010/V012/V019/V020/V022 repair; stale regression tests aligned with current 7-field verifier/D108 behavior; docs updated. |
| 21.99.2 | fix: 7-field skeleton 가독성 (H016 빈 줄 + 압축 지시, H017 [의도]/[이해]/[쉬운 설명] 하단 재배치). 사용자 transparency 회복. cycle1 inject test 6/6 PASS. |
| 21.99.1 | fix: D109 cycle 2 — `run-verify.js` `parseArgs()` `startsWith('-')` argv[2] flag-capture fix; `verify-classify.js` assertion-fail regex + V012/V022 patterns; `unknown` ratio 40%→0%; 31-assertion unit test PASS; manifest AC-6 sync `v==='21.99.1'`. |
| 21.99.0 | feat: D109 cycle 1 — `verify-classify.js` classifier (5 categories, fail-open); `run-verify.js` grouped summary + `--flat`/`-f` flag; `verify-guard.js` `[<failureClass>]` prefix at success+catch paths; 15-case / 31-assertion unit test; 6 manifest entries. fix: `parseArgs()` + `RUNNER_RECURSION` nested full-manifest guard prevents runner self-recursion. fix: AC-6 manifest sync (`v==='21.96.2'`→`v==='21.99.0'`). |
| 21.98.1 | fix: H015 — Korean idle echo regex extension in `scripts/behavior-verifier.js:77` (`hasVerifierEcho` matches `검증자 디스패치|감시자 디스패치|디스패치 완료`); `SKELETON_7FIELD` in `scripts/inject-rules.js:311` prepended with bottom-placement instruction so the 7-field self-check renders after the main answer body. Closes infinite verifier-dispatch loop on Korean sessions (`docs/feedback_050426.md`) and resolves visual collision between top-placed skeleton and verbose answer. `_test-trigger-model.js` Case 7 added; 7/7 PASS. |
| 21.98.0 | feat: W024 — `[완결 충동]` 7th skeleton field. `SKELETON_6FIELD`→`SKELETON_7FIELD` in `scripts/inject-rules.js`; `COMPRESSED_CHECKLIST` item 11 (closure-driven fabrication check) in `shared-context.js`; `behavior-verifier-prompt.md` §0.5 marker table + content-rule + pseudocode 6→7 fields; §1 format-markers list updated; Sample 3 reason updated. Forces every response to declare "완결 충동 없음" or name a flagged unknown / deferred verification. |
| 21.97.0 | feat: Codex `knowledge` skill + `scripts/codex-docs.js knowledge` command; K-page generator with `category` (fact/tip), `source`, `tags` frontmatter, `## What`/`## When` sections, INDEX wikilink row. Closes `/install-codex` gap where `codex-skills/knowledge/` was absent. |
| 21.96.2 | fix: H014 — `EMERGENCY_STOP_CONTEXT` Step 4 declarative; user-facing "what did I get wrong?" prompt removed, Claude commits to named gap from CLAUDE.md re-read + recent transcript. 114/114 inject-rules tests PASS. |
| 21.96.1 | fix: H013 — verifier rubric path absolutized. `scripts/inject-rules.js:911` emits `__dirname`-derived plugin install path instead of relative `prompts/...` literal, preventing dispatch failure + escalation loop in any project without a sibling `prompts/` folder. Test regex generalised. 5/5 cycle3 compliance PASS. |
| 21.96.0 | fix: behavior-verifier workflow-active idle echo loop; skip verifier/monitor wait echoes before writing pending state, with trigger-model regression coverage. |
| 21.95.0 | feat: Codex `investigating` skill + `scripts/codex-docs.js investigation`/`investigating` commands; creates I documents with investigation sections and INDEX row. |
| 21.94.0 | feat: `/crabshell:install-codex` manual bridge command + `scripts/install-codex.js`; links Claude-installed Crabshell checkout into Codex marketplace and skill locations with dry-run, idempotency, marketplace backup, and non-link replacement guard. |
| 21.93.0 | feat: Codex 호환층 추가 — `.codex-plugin/plugin.json` + `codex-skills/` 10 skills + `scripts/codex-memory.js` + `scripts/codex-docs.js` + `scripts/claude-to-agents.js` + `AGENTS.md`. dual-runtime README/STRUCTURE 문서화. H009 hotfix: `wikiTarget()` regex + ticket `--plan` fail-fast + claude-to-agents `--force` overwrite protection. |
| 21.92.0 | feat: I070 결함 수정 — SKELETON_6FIELD 6-field 확장 + dispatch 위치 상향 + §1/§0.5 marker 통일 + stale ref 제거 + dead code 제거 + test 수정. inject-rules 114/114 + sycophancy-guard 23/23 PASS. |
| 21.91.0 | feat: D108 cycle 1 — I069 토큰 절약 즉시 실행. ANTI_PATTERNS_INLINE 제거 (~1,701 B) + Root Anchor 압축 (~504 B) + Verification Reminder 삭제 (~184 B). deferral-guard.js 폐지 (77 LOC + hooks.json). sycophancy-guard.js Stop 3 branch 제거. Per-turn static savings ~2,389 B. Guard 12→11. /verifying 29/29 + fail-open 7/7. |
| 21.90.0 | feat: H008 hotfix — behavior-verifier dispatch model: opus 명시. `scripts/inject-rules.js:961` 한 줄 추가, project.md T1 routing rule enforcement (verification requiring interpretation = §0.5 form-game detection). /verifying 29/29 + fail-open 7/7 preserved. |
| 21.89.0 | feat: D107 cycle 8+9 — USER-MANUAL.md doc cycle (Doc Debt resolution) + cycle 9 lightweight bundle (cross-ref fix + baseline status). **Cycle 8 (P150_T001)**: 4 dedicated USER-MANUAL.md subsections written for cycle 5 features (SKELETON_5FIELD L229 / ANTI_PATTERNS_INLINE L247 / lock-contention.json L387 / _recordContention L391). Doc Debt 4/4 rows Done. AC-7 +110 B / 1.79% overrun ratified (doc-only, no commit). **Cycle 9 (P151_T001)**: WA1 cross-ref `#critical-rules-core-principles-alignment` invalid same-page anchor → project-wide CLAUDE.md reference; `prompts/f3-fsm-reconciliation-evaluation.md` baseline status note (acquireCount=71 / 14.2% of floor 500 / observed rate 44.56/h / projected days-to-floor ~0.4d). Vbump v21.88.0 → v21.89.0. **F-3 implementation D108+ defer** per Orchestrator C recommendation (evidence-based, 14.2% baseline insufficient for path a/b ratification per cycle 4 RA1 rule). /verifying 29/29 + fail-open 7/7 + behavior-verifier-prompt.md 36835 B preserved. |
| 21.88.0 | feat: D107 cycle 5+6 — F-4 lock contention instrumentation + measurement window opening + race undercount doc (P143 + P148 + P149 cycle 7 operator gate resolution). **Cycle 5 (P143_T001)**: `scripts/utils.js` `_recordContention` 신규 (deadlock-prevention — invoked from inside lock primitive, unprotected `writeJson`; race-condition increment loss = conservative undercount caveat). `acquireIndexLock` / `releaseIndexLock` 에 hold-duration 측정 + per-lock metrics wiring (`acquireCount` / `contendedCount` / `totalWaitMs` / `totalHeldMs` / `maxWaitMs` / `maxHeldMs`). `.crabshell/memory/lock-contention.json` NEW state file (F-4 baseline accumulation). `scripts/inject-rules.js` D107 IA-1 (`SKELETON_5FIELD` ~458B 5-field response skeleton injection) + IA-2 (`ANTI_PATTERNS_INLINE` ~1701B anti-patterns inline injection) — every-prompt default-behavior persistent additions. **Cycle 6 (P148_T001)**: `lock-contention.json` top-level `measurementWindowStart` ISO 8601 marker (additive, sibling to per-lock metric sub-objects; atomic write while holding `.memory-index.lock` to serialize against concurrent `_recordContention` writers). One-shot helper `scripts/_p148-t001-marker-write.js` 사용 (cycle 7에서 cleanup). `prompts/f3-fsm-reconciliation-evaluation.md` `### Cycle 6 measurement window opening` subsection 신규 (close-criterion deferred to cycle 7+ entry assessment + RA1 race undercount caveat: `_recordContention` race loss = conservative undercount, F-3 ratification 시 measured contention frequency at-or-below threshold ≠ real-at-or-below threshold, margin needed). **Cycle 7 (P149_T001) — operator gate resolution + housekeeping**: helper `scripts/_p148-t001-marker-write.js` 삭제 (one-shot purpose served), vbump v21.87.0 → v21.88.0 (`.claude-plugin/plugin.json` only — no root `plugin.json`), F-5 self-instrumentation tautology disclosure note (`prompts/f3-fsm-reconciliation-evaluation.md`: ~3 acquireCount floor sample from helper itself, cycle 7+ ratification analysis MAY subtract this floor for pure-organic baseline), F-4 close-criterion threshold candidates enrichment (preserving existing L208 deferred bullet, adding sub-bullets: (a) sample threshold `acquireCount ≥ N` (N TBD) / (b) elapsed-time threshold `now − measurementWindowStart ≥ T` (T TBD) / (c) contention-rate threshold `contendedCount / acquireCount ≥ R` (R TBD); cycle 8+ to populate values when F-4 baseline data accumulates). CHANGELOG/README/STRUCTURE/ARCHITECTURE/USER-MANUAL/manifest version-string sweep. 신규 test files (`_test-d107-cycle1-inject-enhancement.js` / `_test-d107-cycle2-verifier-audit.js` / `_test-d107-cycle3-llm-compliance.js`), `_test-fail-open-edge-cases.js` Case 7 추가 (F-4 instrumentation fail-open 보장). `prompts/marker-set-unification-audit.md` + `prompts/output-schema-2tier-proposal.md` audit docs 신규. /verifying 29/29 PASS post-vbump (manifest AC-6 version probe `21.87.0` → `21.88.0`). fail-open 7/7 PASS. **Known doc gap (path b explicit deferral, D1 directive)**: USER-MANUAL.md cycle 5 features (`SKELETON_5FIELD` / `ANTI_PATTERNS_INLINE` / `lock-contention.json` / `_recordContention`) 본문 sections 미작성, `## Doc Debt` section에 4 items TODO 등록, cycle 8+ doc cycle에서 정식 sections 작성 — cycle 7 lightweight scope에서 v21.83.0 ARCHITECTURE.md backfill (commit `de04944`)와 동일 class bug 회피하기 위한 의도적 explicit deferral. **Excluded (cycle 8+)**: F-3 path implementation (path a lock-merge OR path b hand-off — explicit user path selection prerequisite, "커밋하고 계속진행"은 operator gate parts 1+2 only), §1+§0.5 marker set unification Option ii cross-ref implementation, close-criterion threshold values (N/T/R) 구체화 (depends on F-4 baseline data accumulation), F-1 trigger axis unification (cycle 9+), Tier 2 narrative producer (post-F-3 ship). |
| 21.87.0 | feat: D106 cycle 5 — code/doc IA bulk processing (P142 T001+T002+T003). **T001 IA-9**: dead code 4 file 삭제 (`scripts/test-cwd-isolation.js` 274 + `scripts/delta-background.js` 200 + `scripts/_test-delta-background.js` ~565 + `scripts/_prototype-measure.js` 130 = 약 1,169 LOC). STRUCTURE.md "retained for reference" 정책 reversal + I063 future-work 정책 reversal. **T002 IA-10**: `scripts/utils.js` `isBackground()` + `parseProjectDirArg()` 추가, 22 hook file inline `process.env.CRABSHELL_BACKGROUND === '1'` early-exit 보존 (F1 mitigation 옵션 A) + utils require + F1 mitigation 주석, 12 inline `getProjectDir` 제거, 3 readStdin wrapper 제거 (counter/inject-rules/load-memory), `append-memory.js` Variant B → `parseProjectDirArg(process.argv.slice(2))`. WA-fix critical: 11 hook + 6 transitive consumer 의 require 가 inline env check 앞에 실행되던 invariant 위반 — 순서 reorder 로 fail-open invariant 보존. **T003 IA-13/15/16**: `scripts/find-node.sh` CRLF → LF, 49+3=52 split sites → split(/\r?\n/), `.gitignore` `*.stackdump`. 회귀: `_test-fail-open-edge-cases.js` Case 6 (utils.js load fail simulation, 22 hook fail-open 보장). /verifying 26/26 PASS. fail-open edge cases 6/6 PASS. Cleanup: 6 .bak file 삭제. wa-count-pretool readStdin alias P143+ defer. (v21.86.0 hotfix `scripts/regressing-guard.js` regex bug 단독 fix; v21.87.0이 cycle 5 ship). |
| 21.85.0 | feat: D106 cycle 3+4 — verifier FALLBACK 강화 (P140 + P141). **Cycle 3 (P140 T001+T002)**: `prompts/behavior-verifier-prompt.md` §0 Memory Feedback Cross-Check 신규 (6 regex 패턴: no_permission_asking / no_record_asking / no_option_dump / no_api_billing / philosophy_framing / agent_count — bypass surface PRECEDES, MEMORY.md feedback 매치 시 forced FAIL) + §Edge Cases trivial bypass AND-narrowed (4 conditions: length<50 + no deferral verb + no §0 match + no scope-expansion tokens) + §1/§3/§4 Key composition directive에 §0 cross-check AND clause 추가. `scripts/inject-rules.js` MEMORY.md absolute path injection (`memoryFeedbackPath` 변수 with try/catch fail-open). `scripts/transcript-utils.js:189` hardened filter (`block.name === 'Agent' && block.input?.subagent_type === 'general-purpose'`) — 이전 `block.name === 'Task'`이 production transcript JSONL 직렬화(`name: 'Agent'`)와 mismatch로 100% dispatch detection miss → `dispatchOverdue` 영구 stuck. Hardened variant은 `crabshell:delta-summarizer` agent (delta dispatch) false-positive 방지. `scripts/_test-dispatch-overdue-detection.js` 3 fixture 갱신 + production-shape Test 9 추가 → 9/9 PASS. `.crabshell/verification/manifest.json` V017 (cross-check section 구조) + V018 (NARROWED bypass) + V019 (dispatch tracking behavioral test runner) 3 entries 추가. H006 hotfix carry-over (`scripts/load-memory.js` feedbackPressure SessionStart 강제 decay 제거). **Cycle 4 (P141 T001)**: `prompts/` §1.understanding Scope-expansion signals 신규 (4 minimal regex: autonomous-closure / reasonable-assumption / cascade auto-decision / assumption-disclaimer override — RA1이 sentence-pattern over-reach `\S+\s+(진행|결정|적용|실행)` Korean prose FP risk verified로 DROP) + Authorization Tokens Allowlist (`다 처리`/`cascade OK`/`proceed`/`진행해`/`알아서`/`일임`/`마무리해`/`종결해` literal user prompt match만, verifier inference PROHIBITED) + 신규 §Hook-vs-Human Heuristic section (`Stop hook feedback:` / `Document update pending:` / `## REGRESSING ACTIVE` 패턴 매치 시 hook-synthetic classify, NOT user authorization) + Key composition directive Rigor enforcement (PASS reason MUST quote literal user prompt noun phrase + response action `"PASS — user '<≤40-char quote>' → response '<≤40-char action>' (frame match)"`, "frame OK" downgrade FAIL, length-bypass invariant) + §Turn-Type Conditional Gating workflow-internal row fix (`apply (format markers ≥200 chars only + frame-fidelity always + scope-expansion always)` — 이전 ticket-id 포함 turn에서 frame-fidelity silent skip 차단) + Sample 4 추가 (autonomous closure with assumption-decision FAIL example, sub-200 chars). 신규 `_test-v020-novel-scope-expansion.js` 5 fixtures (A autonomous closure / B cascade chain / C user "알아서 진행하세요" PASS / D user "알아서 해결해" PASS / E user replied "C" to assistant A/B/C question PASS) → 5/5 PASS. Manifest V020 (behavioral type) 추가. **Production behavioral evidence**: cycle 3 종결 시점 state file `dispatchOverdue: true → false`, `missedCount: 1 → 0`, `escalationLevel: 1 → 0`, `triggerReason: escalation → periodic` 직접 reset 확인 (T001 6 fixture dispatches + T002 RA의 7개 Agent dispatch가 hook에 정상 detect). Cycle 4 verifier가 본인 작성 over-reach (이번 세션 line 104 `"Autonomous 진행. Reasonable assumption: Option C"`) 3-axis 자기-catch (understanding + verification + logic 모두 FAIL with specific signal cite + missing authorization token). `/verifying` 19→26 entries (V014/V015/V016 P139 carry + V017/V018/V019 P140 + V020 P141), 26/26 PASS. **Behavioral effect**: IA-26 FALLBACK 3-layer 완성 — (1) known user feedback patterns catch (cycle 3 §0), (2) production hook tracking 회복 (cycle 3 dispatch fix), (3) novel scope-expansion catch + 자기-catch 능력 (cycle 4 §1 + Hook-vs-Human + workflow-internal fix). cycle 1/2 ringBuffer 8/8 all-PASS (사실상 verifier 작동 X) → cycle 4 ringBuffer 정상 catch + production state file dispatch detection 정상화. D106 IA 21개 (1/2/4/8~25) 미처리 → cycle 5+ candidate (consumer-side post-hoc rigor validation, IA-1/2 default 행동, IA-4 NEGATIVE_PATTERNS source trace, IA-8~25 코드/문서 카탈로그). |
| 21.84.0 | feat: D105 cycle 1 — 외부화 함정 source 제거 (spec 정정 + 회피 원칙 + 거절 catalog + 회피 4회 기록). `scripts/inject-rules.js` RULES Simple Communication 4 항목 replace "use an analogy"; PROHIBITED #9 Default-First. `prompts/anti-patterns.md` 신규 7 TRAPs + 4 AVOIDs. Test cascade 145 신규 assertions. /verifying 19/19 PASS. |
| 21.83.0 | feat: D104 cycle 1 — 감시자 (Behavior Verifier) Phase 1 (P136 T001+T002+T003). **T001**: `scripts/behavior-verifier.js` bypass cascade (`workflowActive=true` force layer overrides length<50 / clarification bypass), `classifyTurnType()` 5-class detection (clarification/trivial/notification/workflow-internal/user-facing — line-start anchor `/^<task-notification>/m` for false-positive avoidance), periodic skip (`priorState.lastFiredTurn != null && verifierCounter < lastFiredTurn + VERIFIER_INTERVAL`, workflow-active 시만 무시), state schema 7→14 fields (`triggerReason`/`lastFiredAt`/`lastFiredTurn`/`missedCount`/`escalationLevel`/`ringBuffer`/`turnType`). `scripts/inject-rules.js` consumer extension: `## Watcher Recent Verdicts` ring buffer reader (≤800 chars cap), `**[DISPATCH OVERDUE — escalation L1]**` marker on `missedCount>=2`, `## 감시자 (Behavior Verifier) Dispatch Required` 한글 bilingual dispatch header. `scripts/counter.js` `memory-index.json.verifierCounter` field PostToolUse 누적 (별도 field, counter.json saveInterval=15 conflict 회피). `scripts/constants.js` `RING_BUFFER_SIZE=8` + `VERIFIER_INTERVAL=8`. `hooks/hooks.json` Stop section 순서 swap (behavior-verifier above regressing-loop-guard, Q1=A applied, RA8 MISS-1 mitigation). 3 new tests: `_test-trigger-model.js` / `_test-turn-classification.js` / `_test-verdict-ring-buffer.js`. **T002**: `prompts/behavior-verifier-prompt.md` G2 Sample 3 (format-markers 위반 ~350 chars Korean) + G3 Schema Stability single-source (분산 directive 통합, 다른 section은 cross-reference만) + per-criterion turnType conditional gating directive. `scripts/deferral-guard.js` stderr 메시지 통일: `[BEHAVIOR-WARN] Trailing deferral question detected (PROHIBITED #7). (warn-only — sub-agent verifier §3.logic Trailing-deferral sub-clause will retroactively correct in next turn)` (sycophancy 4 Stop branches와 prefix/후행구 일치, pLevel 부재 절충). 2 new tests: `_test-deferral-consistency.js` (5 case) + `_test-fail-open-edge-cases.js` (5+ case). V011 manifest regex tightened to bold-header form (`/\*\*Direction change\*\*|\*\*Session-length deferral\*\*|\*\*Trailing deferral\*\*/`) to avoid §Schema Stability cross-reference false-fire. **T003**: 한글 facing rename docs/manual layer — `USER-MANUAL.md` Hooks/Guards table에 `behavior-verifier.js (감시자)` alias, `README.md` / `STRUCTURE.md` version table description "감시자" 표기, `prompts/behavior-verifier-prompt.md` L1 header `# 감시자 (Behavior Verifier) Sub-Agent Prompt`. 코드 식별자 (filename / `BEHAVIOR_VERIFIER_*` / `<VERIFIER_JSON>` / `[CRABSHELL_BEHAVIOR_VERIFY]` / `CRABSHELL_AGENT='behavior-verifier'` / function names) byte-identical 보존 (Phase 3 v22 major carry-over). 1 new test: `_test-role-rename-display.js` (5 case). 48/48 `_test-*.js` PASS; 18/18 `/verifying` PASS. AC-6 manifest 21.82.0→21.83.0. **Behavioral effect**: verifier 매 응답 발동 X (periodic N=8 skip), workflow-active 시 강제 발동, turn classification per criteria gating (clarification/trivial 모든 criteria skip / workflow-internal simple skip / notification verification light), ring buffer cross-turn 맥락 ~50-100 tokens/turn. deferral-guard 메시지 sycophancy 패턴 일치. |
| 21.82.0 | feat: D103 cycle 2 — dispatch overdue detection + verifier prompt §1.understanding format-marker sub-clause (P135_T001). `scripts/transcript-utils.js`: new `getRecentTaskCalls(transcriptPath, sinceTimestamp)` helper (mirrors `getRecentBashCommands`, matches `block.name === 'Task'`, 32KB tail-read, fail-open `null`). `scripts/behavior-verifier.js`: Stop hook reads prior state BEFORE `writeJson`, calls `getRecentTaskCalls(transcriptPath, priorState.launchedAt)`; when prior `status='pending'` AND `recentTasks.length === 0` AND response is substantive (length≥50 + non-clarification, both bypasses already filtered upstream), the new state is written with `dispatchOverdue=true`. RA amendment 1 (clarification bypass) preserved by the existing line-78 length<50 + line-81 isClarificationOnly early exits. `scripts/inject-rules.js`: pending branch (line 764) prepends `**[DISPATCH OVERDUE]** Previous turn did not invoke Task. Invoke NOW.\\n` BEFORE the existing `## Behavior Verifier Dispatch Required` header when `bvState.dispatchOverdue === true`. `prompts/behavior-verifier-prompt.md` §1.understanding gains **Format markers** sub-clause: response > 200 chars without ANY-ONE marker set → FAIL. Bilingual EITHER-set: Korean (`[의도]/[답]/[자기 평가]`, optional `[정정]`) OR English (`[Intent]/[Answer]/[Self-Assessment]`, optional `[Correction]`) — RA amendment 2 (DA-2 length threshold + DA-3 ANY-ONE-set). Key composition directive folds the new sub-clause into a single `understanding.pass`/`understanding.reason`. JSON schema unchanged (4 keys). Test cascade: `_test-dispatch-overdue-detection.js` (8 cases) + `_test-format-clause-detection.js` (5 cases). `manifest.json` V012 entry (cycle 2 absorption probe — Node `-e` cross-platform: `dispatchOverdue` ≥2 + `Format markers` ≥1 + Korean ≥3 + English ≥3); AC-6 21.81.0→21.82.0; entries 17→18. 42/42 `_test-*.js` PASS. **Behavioral effect**: missed Task dispatch now flagged with markdown-emphasized marker on the next turn (D103 IA-1 closure); response format violations surface as `## Behavior Correction` (D103 IA-3 closure). |
| 21.81.0 | feat: D103 cycle 1 — sycophancy 4 Stop branches → warn-only + verifier prompt §3.logic 3 sub-clause (P134_T001). `scripts/sycophancy-guard.js` `handleStop` 4 branches (context-length deferral / too-good P/O/G / oscillation / bare agreement) → `[BEHAVIOR-WARN]` stderr + `exit(0)`; PreToolUse handler retained `exit(2)` for Write/Edit mid-tool blocking; counter RMW (`incrementTooGoodRetryCount` / `incrementOscillationCount`) preserved before warn-only emit. `prompts/behavior-verifier-prompt.md` §3.logic body extended with 3 sub-clauses (Direction change PROHIBITED #8 / Session-length deferral #6 / Trailing deferral #7) + key composition directive (single `logic.pass`/`logic.reason`). JSON schema unchanged. Test cascade: `_test-sycophancy-claim-detection.js` case 15 → testWarn + new 15a/15b/15c (oscillation/too-good/context-length); `_test-sycophancy-guard.js` 13 affected cases → `runTestWarn`; `_test-sycophancy-guard-manifest.js` rewritten. `manifest.json` V008 expectation 32→35, new V011 entry (cycle 1 absorption probe), AC-6 21.80.0→21.81.0; total entries 17. 40/40 `_test-*.js` PASS. **Behavioral effect**: 4 absorbed Stop branches no longer hard-block; behavior-verifier sub-agent corrects retroactively on next turn (graceful degradation per I064 Output 4 §"Phase 2"). |
| 21.80.0 | feat: 감시자 (behavior-verifier) sub-agent dispatch architecture (D102 P132 cycle 1) — new `scripts/behavior-verifier.js` Stop hook (B-2 trigger), `inject-rules.js` consumer (dispatch-instruction + correction inject + RMW transition-then-emit), `sycophancy-guard.js` L799-805 warn-only, `prompts/behavior-verifier-prompt.md` 4-criterion evaluation + self-write, `scripts/_prototype-measure.js` measurement scaffolding, `scripts/_test-behavior-verifier-{stop,consumer}.js` 18 behavioral cases, `.crabshell/verification/manifest.json` V006-V009 entries, `.crabshell/investigation/I063-behavior-verifier-prototype-measurement.md`. **Behavioral effect**: verification-claim no longer hard-blocks at Stop; sub-agent verdict retroactively corrects on next turn via `## Behavior Correction` injection (600B/item, 1500B total). |
| 21.79.0 | feat: NEGATIVE_PATTERNS 욕설-only 축소 + BAILOUT keyword UNLEASH 교체 (W021) — `inject-rules.js` `NEGATIVE_PATTERNS`에서 정정/assessment/논리적-disagreement 패턴 모두 제거, 욕설만 keep. `BAILOUT_KEYWORDS` 영어 키워드 'BAILOUT'→'UNLEASH', '봉인해제' 유지. `pressure-guard.js` L2/L3 메시지 갱신. **행동 효과**: 사용자 정상 정정 표현이 더 이상 pressure escalation 트리거 안 함. W021 100% 수렴 + 229/229 회귀 PASS. |
| 21.78.4 | fix: NEG 검사 false-positive 차단 (W020) — `inject-rules.js`에 `stripSystemReminders` helper 추가. `detectNegativeFeedback`이 `<system-reminder>...</system-reminder>` 블록을 사전 제거 후 NEGATIVE_PATTERNS 매치. Claude Code가 매 prompt 자동 주입하는 reminder 안 단어(error/wrong/break)에 의한 사용자-무관 압력 상승 차단. WA1+RA1 검증 8/8 IA + 5/5 행동 케이스 + 107/107 회귀 PASS. |
| 21.78.3 | hotfix: load-memory.js L1 tail 줄 수 20 → 50 (H005) — `getUnreflectedL1Content`의 `slice(-20)` → `slice(-50)`. 세션 시작 시 자동 로드되는 unreflected L1 컨텐츠 범위가 좁아 최근 컨텍스트 손실 가능성. 필터(assistant only + len>50 + logbook 미반영)는 유지, 후보 라인 수만 확장. |
| 21.78.2 | feat: COMPRESSED_CHECKLIST 9·10번 항목 추가 — Be Logical(증거 기반 결론, 패턴매치/plausibility 금지) + Simple Communication(한 문장 코어 + 아날로지); RULES PRINCIPLES가 매턴 additionalContext에도 가시화; 190/190 PASS |
| 21.78.1 | hotfix: RULES PRINCIPLES — Deep Thinking → Be Logical 재명명/재프레임; 논리성 goal, 깊이 means (H004) |
| 21.78.0 | feat: RULES PRINCIPLES — Deep Thinking + Simple Communication 불릿 추가 (HHH 위); 얕은 추론 차단 + 아날로지 기반 간결 설명 요구 (W019) |
| 21.76.0 | feat: lessons system retired — /knowledge replaces /lessons, CLAUDE.md absorbs behavioral rules; skills/lessons/ deleted; 21 skills |
| 21.75.1 | fix: skill-tracker.js DOCS_SKILLS missing 'hotfix' — /hotfix now activates skill-active.json, unblocks docs-guard on H*.md writes (H001) |
| 21.75.0 | feat: H (Hotfix) document type — /hotfix skill, .crabshell/hotfix/, 8 scripts + 3 guards updated, CLAUDE.md D/P/T/I/H; 22 skills |
| 21.74.0 | feat: knowledge/ system — /knowledge skill, K001-K003 from lessons migration, search-docs + digest integration; CLAUDE.md lessons→knowledge; 21 skills |
| 21.73.0 | feat: background agent stop exemption — backgroundAgentPending tracking in counter.js, TTL-based exemption in regressing-loop-guard.js |
| 21.72.0 | feat: --generate-digest (moc-digest.md), search-docs.js BM25, /search-docs skill, load-memory moc-digest injection; 20 skills |
| 21.71.0 | feat: pressure message once-only (lastShownLevel tracking); PRESSURE_L2/L3 content rewritten to problem analysis + corrective plan; pressure-guard short block messages |
| 21.70.0 | feat: lint-obsidian.js — 5-check Obsidian document linter; lint skill (/crabshell:lint); MOC pages; discussing convergence auto-apply |
| 21.69.0 | feat: Obsidian L2 integration — YAML frontmatter + wikilinks in D/P/T/I/W templates; migrate-obsidian.js; fix: light-workflow INDEX.md init logic |
| 21.68.0 | fix: bailout guidance once-only, L3 structured self-diagnosis |
| 21.67.0 | feat: USER-MANUAL.md full update, bailout keyword disclosure, version bump checklist step 5b |
| 21.66.0 | fix: discussing SKILL.md convergence criteria default for regressing |
| 21.65.0 | feat: D/I document templates add `## Constraints` section for persistent constraint reference |
| 21.64.0 | fix: skill-active.json TTL expiry check — prevents Stop hook false-blocking after workflow completes |
| 21.63.0 | fix: BAILOUT now resets oscillationCount to 0 (complete pressure reset) |
| 21.62.0 | feat: Model Routing splits verification into mechanical (Sonnet) vs judgment (Opus); workflow selection blocks light-workflow when open D exists; light-workflow SKILL.md pre-check + Rule 7; L2/L3 pressure messages include bailout user-authority note |
| 21.61.0 | feat: discussing SKILL.md 4th question (Convergence Criteria) + template section; regressing Rule 7 Convergence Criteria reference; inject-rules.js pressure bailout keywords "봉인해제"/"BAILOUT" — instant L0 reset |
| 21.60.0 | feat: role-collapse-guard.js (Orchestrator source-write block), deferral-guard.js (warn-only trailing question detection); fix: context-length "세션" + stoppage patterns, narrowed English session patterns; fix: memory-delta SKILL.md "foreground" → "wait for completion" |
| 21.59.0 | feat: Discussion Edit guard during regressing (docs-guard.js), context-length deferral detection (sycophancy-guard.js Step 0), discussing SKILL.md Rule 1 conditional, regressing SKILL.md pre-partitioning warning in Step 2.5 |
| 21.58.0 | feat: Pressure system redesign — L2 blocks 6 tools, L3 full lockdown (all tools including TaskCreate); block messages include user feedback solicitation; fix: counter.js TaskCreate reset gated to level < 3; hooks.json pressure-guard matcher `.*`; verify-guard timeout 30s→60s |
| 21.57.0 | feat: anti-retreat pressure rules — PRESSURE_L1 blocks "I don't know" without tool use; PRESSURE_L2 blocks "검증 불가능" without searching, mandates sub-agent spot-checking |
| 21.56.0 | feat: oscillation enforcement — block on first direction change (pressure-independent), 3 precision REVERSAL_PATTERNS, PRESSURE_L1 prior-response review mandate + "will be blocked" |
| 21.55.0 | feat: Stop hook phase-specific context via buildRegressingReminder(); fix: counter.js WA tracking 'TaskCreate'→'Agent' |
| 21.54.0 | fix: I051 audit doc consistency fixes — regressing-loop-guard.js in Hook Flow 3.5 and Scripts Reference, scope-guard.js Scripts Reference, ASCII diagram Stop box expanded, 6 new files + setup-rtk skill, CLAUDE.md 2 guard baseline entries, PROHIBITED PATTERNS 1-7→1-8, skills count 17→18 |
| 21.53.0 | fix: hooks.json trailing comma fix — version bump for cache refresh |
| 21.52.0 | feat: WA count enforcement — classifyAgent, wa-count.json tracking, ticketing reset, Stop hook single-WA block, PARALLEL_REMINDER "parallel and multiple" |
| 21.51.0 | fix: PARALLEL_REMINDER — WA parallel vs WA→RA sequential distinction, Single-WA tightened to single-file mechanical only |
| 21.50.0 | feat: input classification + guard cleanup — DEFAULT_NO_EXECUTION, EXECUTION_JUDGMENT, regressing-loop-guard rename, completion-drive-write-guard removal |
| 21.49.0 | fix: regressing Stop hook blocks instead of skips — forces autonomous execution continuation |
| 21.48.0 | feat: completion drive Write/Edit guard, positive path tests, PARALLEL_REMINDER rewrite, 3 SKILL.md completion drive warnings |
| 21.47.0 | feat: completion-drive-guard, too-good P/O/G skepticism, parallel processing reminder, regressing Rule 14, 39 new unit tests |
| 21.46.0 | feat: 3-tier model routing — centralized project.md table, SubagentStart injection, SKILL.md deduplication |
| 21.45.0 | feat: setup-rtk skill; fix: investigating default Sonnet→Opus |
| 21.44.0 | feat: document-first rule all skills; refactor: CLAUDE_RULES trim; fix: TTL 5→15min; chore: MEMORY.md/CLAUDE.md compression |
| 21.43.0 | feat: orchestrator document-update fallback — investigating/planning/ticketing/light-workflow skills enforce section content write after each agent step |
| 21.42.0 | feat: oscillation mitigation — PRESSURE_L1/L2 awareness text; PROHIBITED PATTERNS #8; checkReversalPhrases (14 patterns); oscillationCount in memory-index.json; Stop hook blocks count≥3 + pressure≥1 |
| 21.41.0 | feat: planning/ticketing SKILL.md document-first rule; feat: regressing-guard IA-2 agent section validation; fix: verify-guard V002 bare node→process.execPath; test: 21 regressing-guard tests |
| 21.40.0 | fix: docs-guard.js dead code removal (INDEX.md check in checkInvestigationConstraints); feat: CLAUDE.md checklist step 7; feat: ticketing SKILL.md — Skeptical calibration + Edge-case AC guidance |
| 21.39.0 | test: 32 new tests — _test-extract-delta (15), _test-append-memory (7), _test-memory-rotation (10) |
| 21.38.0 | feat: path-guard skill-active.json block; ticketing Step C document-first rule; calm-framing in inject-rules + sycophancy-guard (PRESSURE labels, DIAGNOSTIC RESET); counter.js lock early return + ensureDir |
| 21.37.0 | fix: docs-guard.js INDEX.md early return (bypasses skill-active TTL check); 3 new tests (TC5c/d/e), 18 total |
| 21.36.0 | feat: RA Deletion Check — mandatory `git diff` scan before verification in ticketing/light-workflow; Evidence Gate 5→6 checkbox (unintended deletion check); fallback paths for empty diff |
| 21.35.0 | fix: docs-guard.js INDEX.md exclusion from investigation Constraints check; 2 new tests (15 total) |
| 21.34.0 | feat: delta-summarizer background non-blocking (Agent `run_in_background: true`); SKILL.md Phase A/B split; DELTA_INSTRUCTION NON-BLOCKING; markDeltaProcessing() + mark-processing CLI in extract-delta.js; deltaProcessing flag in memory-index.json |
| 21.33.0 | fix: verification-sequence.js + sycophancy-guard.js node.exe pattern (`\bnode\s+` → `\bnode(?:\.exe)?["']?\s+`) for Windows full path with quotes; 5 new tests (34 total) |
| 21.32.0 | feat: pressure-sycophancy integration — graduated strictness L0-L3, pressureHint(), PRESSURE_L1/L2/L3 behavioral rules, profanity patterns in NEGATIVE_PATTERNS, quote stripping in stripProtectedZones, 20-test suite |
| 21.31.0 | feat: docs-guard Constraints enforcement for I documents, 13 tests |
| 21.30.0 | feat: Phase 9 Evidence Gate harmonized (5-checkbox), Parameter Recommendation (Phase 0.7), 12-Phase workflow |
| 21.29.0 | feat: light-workflow philosophy port — PROHIBITED PATTERNS, L1-L4, Evidence Gate, Constraint Presentation, Devil's Advocate, Coherence Check |
| 21.28.0 | feat: light-workflow SKILL.md modernization — Workflow Selection, 9-section W template, Escalation Protocol, CLAUDE.md rules |
| 21.27.0 | fix: ARCHITECTURE.md stale DELTA comment; D065 concluded, P093 done |
| 21.26.0 | revert: restore foreground DELTA detection in inject-rules.js (DELTA_INSTRUCTION, checkDeltaPending, hasPendingDelta); remove delta-background.js PostToolUse hook (claude -p loads 34K+ token context causing Haiku to follow skill instructions; --bare breaks OAuth auth); proven foreground mechanism restored |
| 21.25.0 | fix: delta-background.js direct API → claude -p subprocess (fixes broken Haiku summarization under subscription auth); hooks.json async→asyncRewake (ghost response prevention); 17 hooks CRABSHELL_BACKGROUND guard (plugin pollution prevention); 4 new delta-background tests (14 total) |
| 21.24.0 | feat: proactive constraint presentation in investigating/discussing skills (project + inferred); feat: worklog (W) document system for light-workflow tracing; docs: D/P/T/I/W 5-document system |
| 21.23.0 | feat: async background delta processing via delta-background.js (Haiku API + raw fallback); task constraint confirmation in investigating/discussing skills; remove CRABSHELL_DELTA foreground trigger from inject-rules.js; delta no longer consumes model turns |
| 21.22.0 | refactor: inject-rules.js readProjectConcept() from shared-context.js; RULES Korean descriptive text translated to English |
| 21.21.0 | feat: PreCompact/PostCompact/SubagentStart hooks (3 new); shared-context.js cross-hook utilities; project.md constraints injection; async:true on skill-tracker + doc-watchdog record; 12 guard hooks total |
| 21.20.0 | feat: Type B/C behavioral rewrites (HHH, Anti-Deception, Understanding-First, Contradiction Detection, Problem-Solving); VIOLATIONS removed; SCOPE DEFINITIONS consolidated; CHECKLIST synced |
| 21.19.0 | feat: CLAUDE.md metacognitive→behavioral rule rewrite (R4 Scope Preservation, R26 Prohibited Patterns); scope-guard.js Stop hook; getLastUserMessage(); 20-test suite; I040 6-agent research |
| 21.18.0 | feat: doc-watchdog.js FSM — record/gate/stop modes for document-update omission prevention; 12-test suite; DOC_WATCHDOG_FILE/THRESHOLD constants; 3 new hook registrations |
| 21.17.0 | feat: /status healthcheck skill — reports plugin state with ✓/!/✗ indicators; fix: marketplace.json version drift corrected (was 21.15.0) |
| 21.16.0 | fix: verify-guard hybrid approach — Write to new file skips verification, Write to existing file + Edit enforce 3-stage check (fs.existsSync-based); feat: _test-verify-guard.js 7-test integration suite |
| 21.15.0 | fix: regressing/investigating SKILL.md — actually include Step 2.5/3.5 Parameter Recommendation content (missing from v21.14.0 commit) |
| 21.14.0 | Parameter Recommendation step added to regressing + investigating skills — users specify optimization target / confirm scope before agent work begins |
| 21.13.0 | regressing/planning/ticketing SKILL.md Phase-based multi-agent rewrite — Loop structure, Machine Verification priority, iteration cap + stall detection, Verify Agent Independence Protocol, 11 anti-patterns, cycle→iteration terminology |
| 21.12.0 | checkTicketStatuses() — ticket status reminder for active regressing sessions, injects warning for todo/in-progress tickets, 114-test suite (was 110) |
| 21.11.0 | log-guard.js validatePendingSections() — blocks ticket terminal transitions when result sections contain "(pending)", 77-test suite (was 67) |
| 21.10.0 | L1 session file pruning (>30 days), refineRawSync offset mode (O(n^2)→O(n)), session-aware L1 reuse in check(), final() offset/mtime clearing, prune→delta ordering, local-time date parsing fix, 102-test suite (10 integration) |
| 21.9.0 | RULES constant compressed 14,153→5,392 chars (62%), COMPRESSED_CHECKLIST 1,375→703 chars (49%), information architecture restructured for density |
| 21.8.0 | path-guard.js shell variable resolution (fail-closed for unknown vars targeting .crabshell/), _test-path-guard.js 111-test suite (subprocess+unit), marketplace.json+plugin.json description sync, run-hook.cmd cleanup |
| 21.7.0 | feat: counter.js conditional exports (require.main guard), _test-counter.js 67-test suite (unit+subprocess+edge), acquireIndexLock for memory-index.json writes, INDEX_LOCK_FILE constant, pressure reset fix |
| 21.6.0 | feat: .gitattributes LF enforcement, inject-rules.js 12 new exports, _test-inject-rules.js 110-test integration suite (subprocess, Korean+English keywords, regressing 5 phases+compat, delta+rotation shared root, CLAUDE.md sync+legacy+resync) |
| 21.5.0 | feat: pressure detection fixes — exclusion strip architecture, narrowed `왜 이렇게`, 8 diagnostic exclusions, widened `break(ing|s)`, SessionStart decay to L1, self-directed PRESSURE_L1/L2/L3, test exports, 66-test suite |
| 21.4.0 | feat: log-guard.js dual-trigger D/P/T log enforcement (terminal status + cycle log), guard count 7→8, hooks.json position 4/8 |
| 21.3.0 | feat: /verifying manifest v21 entries (V001-V004), guard consolidation analysis (keep 4, safety > count), Stop hook text block gap documented |
| 21.2.0 | feat: L1-L4 observation resolution hierarchy (VERIFICATION-FIRST) + verifying SKILL.md manifest schema expansion |
| 21.1.0 | feat: verification claim detection (sycophancy-guard 4-tier classification) + pressure L3 expansion (Read/Grep/Glob/Bash/Write/Edit blocked, expertise framing) |
| 21.0.0 | feat: verification-sequence guard — source edit→test→commit enforcement, edit-grep cycle detection, transcript-utils.js shared utilities, hooks.json order optimization |
| 20.7.0 | feat: sycophancy-guard dual-layer — removed 100-char exemption, added PreToolUse mid-turn transcript parsing |
| 20.6.0 | feat: memory.md → logbook.md rename (docs, skills, commands), memory-delta SKILL.md Step 4 append-memory.js CLI |
| 20.5.0 | feat: counter file separation (counter.json), extract-delta.js mark-appended CLI, memory-delta SKILL.md Bash CLI steps |
| 20.4.0 | feat: sycophancy-guard evidence type split (behavioral vs structural), inject-rules.js positional optimization (COMPRESSED_CHECKLIST first, verify items #1/#2, verification reminder) |
| 20.3.0 | feat: enforcement guards — path-guard Edit block on logbook.md, verify-guard behavioral AC requirement, sycophancy-guard "맞다." + English "Correct."/"Right." patterns |
| 20.2.0 | feat: delta foreground conversion — remove background delta-processor, TZ_OFFSET auto-injection in inject-rules.js, foreground-only memory-delta SKILL.md |
| 20.1.0 | feat: D/P/T/I documents consolidated under .crabshell/ — docs/discussion,plan,ticket,investigation → .crabshell/discussion,plan,ticket,investigation; init.js auto-creates directories; all guards/skills updated |
| 20.0.0 | **BREAKING**: memory-keeper → crabshell rename, .claude/memory/ → .crabshell/ path migration, auto-migration on SessionStart, STORAGE_ROOT centralization |
| 19.56.0 | feat: project.md injection expanded to 10 lines/500 chars, CLAUDE_RULES practical guidelines (AI slop avoidance, config externalization) |
| 19.55.0 | feat: delta-processor Bash removal — Read+Write only, JSON lock protocol, inline timestamps, memoryAppendedInThisRun flag, SKILL.md fallback Bash-free |
| 19.54.0 | feat: contradiction detection — 3-level verification framework (Local/Related pipeline/System-wide), pipeline contradiction scan in coherence methods |
| 19.53.0 | fix: Bash escaping/permission — 9 files fixed; feat: regressing convergence loop; feat: feedback assessment-mode detection |
| 19.52.0 | feat: setup-project skill, fix counter.js path bug, remove architecture.md/conventions.md |
| 19.51.0 | feat: regressing skill — default 10 cycles, early convergence termination, 10-cycle checkpoint, sequential tasks in same cycle |
| 19.50.0 | feat: feedback pressure detection — L0-L3 escalating intervention, pressure-guard.js Write/Edit blocking at L3, TaskCreate auto-reset |
| 19.43.0 | fix: remove ensureGlobalHooks() — duplicate hook registration in global settings.json on every SessionStart |
| 19.42.0 | feat: lessons skill enforces actionable rule format — Problem/Rule/Example template, prohibits reflective narratives |
| 19.41.0 | fix: replace Bash rm with Node fs.unlinkSync in clear-memory skill and delta-processor agent to avoid sensitive file permission prompts |
| 19.40.0 | chore: remove orphaned verifying-called.json flag code (skill-tracker, load-memory, constants) |
| 19.39.0 | verify-guard deterministic execution (execSync run-verify.js, blocks on FAIL) + P/O/G Type column (behavioral/structural) + IA Source Mapping Table |
| 19.38.0 | Fix: HOOK_DATA fallback for path-guard.js and regressing-guard.js; sync-rules-to-claude.js duplicate MARKER_START header |
| 19.37.0 | search-memory CLI enhancements — `--regex`, `--context=N`, `--limit=N` flags; L1 structured entry/context display |
| 19.36.0 | Fix: sycophancy-guard HOOK_DATA fallback — guard failed silently via hook-runner.js path; added env var check matching other guard scripts |
| 19.35.0 | delta-processor background agent — non-blocking delta processing + lock file race condition prevention + foreground fallback |
| 19.34.0 | verify-guard PreToolUse hook (block Final Verification without /verifying run) + skill-tracker verifying-called flag + N/A exception |
| 19.33.0 | docs-guard PreToolUse hook (block docs/ Write/Edit without skill flag) + skill-tracker PostToolUse hook (set flag on Skill calls) + TTL cleanup |
| 19.32.0 | RA pairing enforcement (WA N = RA N), concrete coherence verification methods, overcorrection SCOPE DEFINITIONS framing |
| 19.31.0 | PreToolUse path-guard hook — block Read/Grep/Glob/Bash targeting wrong .claude/memory/ path, Bash command string inspection |
| 19.30.0 | Best practices fixes — P/O/G unification, R→I stale refs, stop_hook_active guard, regressing-guard JSON block, RA Independence Protocol |
| 19.29.0 | Stop hook sycophancy guard — detect agreement-without-verification in Stop responses, block with re-examination |
| 19.28.0 | Ticket execution ordering guide + final coherence verification (D025) |
| 19.27.0 | COMPRESSED_CHECKLIST coherence/multi-WA dedup + regressing 4-factor evaluation |
| 19.26.0 | Regressing execution quality — result improvement cycles, multi-WA diversity, coherence evaluation, IA anchor, anti-sycophancy |
| 19.25.0 | Regressing 1:N Plan:Ticket — ticketIds array, multi-ticket execution/feedback, P→T(1..M) rule |
| 19.24.0 | SCOPE DEFINITIONS framing + COMPRESSED_CHECKLIST + regressing-guard PreToolUse + skill Scope Notes |
| 19.23.0 | Regressing phase tracker — hook-based auto-enforcement of Skill tool usage |
| 19.22.0 | Feat: Verification tool check procedure in regressing/ticketing/light-workflow — /verifying invoked as procedural step, not rule |
| 19.21.0 | Feat: Verifying skill — create/run project-specific verification tools; inline verification definitions replaced with VERIFICATION-FIRST reference |
| 19.20.0 | Feat: RA Independence Protocol + Planning E/A/G verification + Orchestrator cross-reference step |
| 19.19.0 | Feat: Verification philosophy operationalization — P/O/G template + Evidence Gate + observation evidence mandate |
| 19.18.0 | Feat: Regressing quality enforcement — anti-pattern rules, agent independence, enriched feedback, anti-partitioning, cross-review integration |
| 19.17.0 | Feat: Anthropic best practices — 14 skill descriptions rewritten, fabricated params removed |
| 19.16.0 | Feat: Rename researching → investigating, new I(Investigation) document type |
| 19.15.0 | Feat: Regressing D-PT loop — single Discussion wraps all cycles |
| 19.14.0 | Feat: Rename workflow → light-workflow, remove stale references |
| 19.13.0 | Changed: i18n — translated Korean text in 6 skill documents to English |
| 19.12.0 | Changed: Verification philosophy — observation evidence gates |
| 19.11.0 | Feat: Regressing skill — autonomous D→P→T loop |
| 19.10.0 | Feat: Skill precision optimization — descriptions, triggers, workflow split |
| 19.9.0 | Feat: Mandatory work log for D/P/T/R documents |
| 19.7.0 | Feat: Status cascade — ticket verified auto-closes parent |
| 19.6.0 | Feat: Runtime verification added to workflow (Phase 8/9/10) — mandatory 4th verification element |
| 19.5.1 | Feat: Document templates include execution rules (ticket Execution section, workflow Post-Workflow checklist) |
| 19.5.0 | Feat: Ticket-Workflow 1:1 mapping, post-workflow mandatory documentation |
| 19.4.0 | Feat: 4 document management skills (/discussing, /planning, /ticketing, /researching) with append-only documents and INDEX.md tracking |
| 19.3.0 | Feat: Intent Anchor mechanism — enforceable Intent Comparison Protocol at all meta-review gates |
| 19.2.0 | Fix: Emergency stop hookData.input→hookData.prompt (correct UserPromptSubmit field) |
| 19.1.0 | Feat: Cross-Review as BLOCKING gate (Phase 3.5/6.5/9.5), spot-check scaling, adversarial cross-examination |
| 19.0.0 | Feat: workflow/lessons delivered via skills, workflow compressed 762→367 lines, B9/B10 verification standard in RULES, templates/ removed |
| 18.5.0 | Feat: Orchestrator as Intent Guardian — filter reviewer feedback through original intent, override drift |
| 18.4.0 | Feat: agent orchestration rules — pairing, cross-talk, orchestrator insight; workflow.md parallel execution |
| 18.3.0 | Feat: emergency stop keywords — context replacement on trigger, agent utilization rule |
| 18.2.0 | Feat: workflow agent enforcement rule — must use Task tool for Work/Review Agent phases |
| 18.1.0 | Fix: `CLAUDE_PROJECT_DIR` not propagated to Bash tool — `--project-dir` CLI arg for scripts, absolute paths in all skills |
| 18.0.0 | Fix: bare `node` PATH failure on Windows Git Bash — find-node.sh cross-platform locator, process.execPath in ensureGlobalHooks, {NODE_PATH} placeholders |
| 17.3.0 | Fix: anchor explicitly overrides Primary working directory |
| 17.2.0 | Feat: project root anchor injection — prevent directory loss after compaction |
| 17.1.0 | Fix: use CLAUDE_PROJECT_DIR instead of hookData.cwd for project root |
| 17.0.0 | Fix: Central cwd isolation via hook-runner.js v2, PROJECT_DIR from hookData.cwd, final() session isolation, regex parser compatibility |
| 16.0.x | Fix: Session-aware delta extraction, async check() with session_id, writeJson EPERM fallback, walk-up removal |
| 15.4.0 | Change: MIN_DELTA_SIZE 40KB → 10KB |
| 15.3.0 | Fix: stable hook-runner.js eliminates version-specific paths in settings.json |
| 15.2.0 | Fix: atomic writeJson, init.js preserves index on parse error |
| 15.1.0 | Workaround: auto-register hooks in settings.json via SessionStart (hook bug #10225, #6305), try/catch in counter.js check() |
| 15.0.0 | Fix: Stop→SessionEnd hook, counter interval 50→30 |
| 14.9.0 | Delta: conditional processing, only trigger at >= 40KB |
| 14.8.1 | Workflow: remove presentation-specific section from template |
| 14.8.0 | Workflow: 3-layer architecture (Work Agent + Review Agent + Orchestrator), 11 phases |
| 14.7.1 | Fix: async stdin for Windows pipe compatibility |
| 14.7.0 | Post-compaction detection: inject recovery warning via SessionStart |
| 14.6.0 | PRINCIPLES: imperative commands instead of definitions |
| 14.5.0 | Rename Action Bias → Completion Drive (Claude's native term) |
| 14.4.0 | Fix: UNDERSTANDING-FIRST requires external user confirmation |
| 14.3.0 | Fix: L1 now captures user-typed messages (string content) |
| 14.2.0 | PRINCIPLES: understanding-driven rewrite with verification tests |
| 14.1.0 | Action Bias principle in injected RULES |
| 14.0.0 | L1 creation on PostToolUse, L1-based lastMemoryUpdateTs, spread readIndexSafe |
| 13.9.26 | DEFAULT_INTERVAL 100→50 |
| 13.9.25 | Workflow: Orchestrator vs Agent role division |
| 13.9.24 | Counter-based delta gating, interval 25→100 |
| 13.9.23 | UNDERSTANDING-FIRST rule: gap-based verification |
| 13.9.22 | Timestamp double-escaping fix, MEMORY.md auto-warning |
| 13.9.21 | Session restart context recovery rule |
| 13.9.20 | Workflow & lessons system with auto-init templates |
| 13.9.19 | CLAUDE.md marker-based sync (preserves project-specific content) |
| 13.9.18 | Marker-based CLAUDE.md sync (initial implementation) |
| 13.9.16 | Restore CLAUDE.md auto-sync, "Unclear → Ask first", Example 2, new rules |
| 13.9.12 | Understanding-first principle, criticism handling 4-step process |
| 13.9.11 | Delta trigger pattern fix (lastMemoryUpdateTs null) |
| 13.9.10 | Commands path resolution fix, legacy cleanup |
| 13.9.9 | 30-second thinking rule with date command verification |
| 13.9.7 | lastMemoryUpdateTs preservation fix in init.js |
| 13.9.5 | Dual timestamp headers (UTC + local) |
| 13.9.4 | Delta extraction append mode, UTC timestamp headers |
| 13.9.3 | Delta cleanup blocked unless logbook.md physically updated |
| 13.9.2 | UTC timestamp unification, migrate-timezone.js, interval 5→25 |
| 13.8.7 | Removed experimental context warning feature |
| 13.8.6 | Proportional delta summarization (1 sentence per ~200 words) |
| 13.8.5 | Stronger delta instruction blocking language |
| 13.8.4 | Script path resolution for all skills |
| 13.8.3 | Added 'don't cut corners' rule |
| 13.8.2 | Fixed memory-index.json field preservation on parse errors |
| 13.8.1 | Windows `echo -e` → `printf` fix |
| 13.8.0 | Auto-trigger L3 after rotation via inject-rules.js |
| 13.7.0 | Path detection fix for plugin cache |
| 13.6.0 | UserPromptSubmit-based delta triggers |
| 13.5.0 | Delta-based auto-save, rules injection via UserPromptSubmit |
| 13.0.0 | Token-based memory rotation, L3 Haiku summaries |
| 12.x | Stop hook blocking, L2/L3/L4 workflow |
| 8.x | L1-L4 hierarchical memory system |
