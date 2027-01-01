# Crabshell User Manual (v21.250.0)

## Why Do You Need This?

Claude Code **forgets everything when a session ends:**
- Work you did yesterday
- Decisions and their reasons
- Project structure
- Bugs found and how you fixed them

Every new session, you have to repeat: "This project is built with React, uses Zustand for state management, JWT for auth..." and so on.

Crabshell solves this problem.

## Installation

In Claude Code:

```text
/plugin marketplace add ZipperBagCoffee/crabshell
/plugin install crabshell
```

**That's it.** It works automatically after installation.

### Antigravity CLI (agy) Installation

After installing Crabshell in Claude Code, run `/crabshell:install-agy` in Claude Code. Without Claude Code, from a clone of this repository:

```bash
git clone https://github.com/ZipperBagCoffee/crabshell
agy plugin install crabshell
agy plugin list
```

Do not use `agy plugin import claude`: it brings Claude's hook file, which agy cannot run, so memory, the rules and the document guard stay off. Run `/crabshell:install-agy` again after each Crabshell update. Crabshell needs agy 1.5.30 or later (`agy --version`; `agy update` installs the newest): an older agy refuses every tool call when a hook has no opinion on it.

agy reads `.antigravity-plugin/plugin.json`, the root `hooks.json` and `skills/`. Its hooks (`scripts/adapters/agy/`):

| agy event | Script | What it does |
|-----------|--------|--------------|
| `SessionStart` | `session-start.js` | Adds project memory to the session, checks `AGENTS.md`/`GEMINI.md` (updating the managed block in a file that already holds it), and appends `RULES` outside the 9,500-char memory budget only when missing or stale (v21.205.0); on startup, one line lists linked git worktrees (v21.215.0), consumes any one-time cross-host sync notice, and spawns background host sync once per new installed version when `autoSyncHosts: true` (v21.225.0) |
| `PreInvocation` | `pre-invocation.js` | Adds runtime anchors and turn state at the start of each prompt (not on later tool-loop calls; no repeated rules copy since v21.203.0); shows the queued special-case, worktree, and `PreToolUse` path advisories (v21.213.0, v21.215.0, v21.226.0); once after agy shortens the conversation, names the file that holds every message of the session (v21.245.0; `CRABSHELL_GUARDS_OFF=shortened-notice` switches it off) |
| `PreToolUse` | `pre-tool-use.js` | Denies writes the path and content-only document guards block (inspecting every hunk of `edit_file` `Edits`, v21.205.0); otherwise gives no opinion (`{}`, v21.242.1), so agy's own permission settings decide, and queues context advisories for `PreInvocation` (v21.226.0); puts the originals into a brief it sees being sent (`handoff-brief`, v21.243.0); the ticket log guard and the work gate (v21.214.0); the discussion close gate also checks recorded git worktrees (v21.215.0) |
| `PostToolUse` | `post-tool-use.js` | Records `SKILL.md` reads and document writes for the work gate, updates the tool-call counter, queues worktree notices, and writes the rules into `AGENTS.md` when a file of the project is changed and neither `AGENTS.md` nor `GEMINI.md` holds them (v21.240.0). Since v21.228.0 (D231) documents created by a successful `codex-docs.js` call are recorded for the work gate; when agy returns no output, new files under the parent folder are compared with a snapshot taken before the call. |
| `Stop` | `stop.js` | Saves every session, one that only asked questions included (v21.239.2), to `logbook.md` as a plain summary (tools, outcome), clears this session's `delta_temp.txt` queue and checks rotation, and never falls back to another session's L1 (v21.205.0) |

agy has no compaction, subagent or session-end hooks, and its PreToolUse output has no context field, so PreToolUse diagnostics go to stderr (non-blocking advisories are not injected via PreToolUse stdout).

### Codex Native Installation

On Windows or Linux, install from the GitHub marketplace:

```bash
codex plugin marketplace add ZipperBagCoffee/crabshell --ref master
codex plugin add crabshell@crabshell-repo
codex plugin list
```

For local development, `codex plugin marketplace add .` works only when `.` is the Crabshell repository root containing `.agents/plugins/marketplace.json`; it does not work from an unrelated target project.

Start a new Codex session, review/trust the Crabshell hook definition, and invoke `crabshell:status`. It reports live installed, activated, trusted, behavior-verified, degraded, drifted, and unsupported states for Claude Code CLI and Codex CLI. Codex desktop-app evidence is kept separate. The old `/crabshell:install-codex` command remains a legacy/development bridge.

Codex automatically loads existing memory and the selected task at SessionStart and uses native prompt, compaction, subagent, path-policy, and Stop hooks. Explicit load/save/search skills remain available. Claude retains its automatic SessionEnd capture (the sycophancy guard was removed in v21.180.0); neither host launches the other.

### What an install contains

Both hosts copy the whole plugin folder into their plugin cache (Claude Code: `~/.claude/plugins/cache`, Codex: `~/.codex/plugins/cache/<marketplace>/<plugin>/<version>/`). This marketplace lists the plugin with `"source": "./"`, a source type with no exclude list, so the tests (`scripts/_test-*.js`), their fixtures and helpers are installed too — about 38% of the tracked files by size. They never run during hooks; they cost only disk space and copy time. Leaving them out would take a different distribution: a `git-subdir` source (the plugin in its own subfolder, tests outside it), an npm package with a `files` list (both hosts can install npm sources), or a `command` source that builds the folder on the user's machine.

---

## Basic Usage (Automatic)

### What Happens in Claude Code

**1. Session Start:**
- When the session holds work, Claude receives its goals, your constraints and its unfinished tickets (**Current Task**, below). Work outside a discussion comes with its current decision and next step.
- Claude also loads the recent logbook, the available archive summary and the knowledge list, in the middle of a task too (v21.239.2). There the logbook leaves room for the knowledge list and the open discussions. A part that does not fit is named with where to read it.
- Project info you set (`project.md`) loaded
- Claude updates the rules in a `CLAUDE.md`, or an existing `AGENTS.md`, that already holds them. While that file holds none, as in a new project, the session receives them at its start (v21.239.2).
- On resume, two reminders appear only when the session receives memory or task text. Check the latest request and files before relying on past notes, and use `search-memory` before concluding something was never recorded because only part of the logbook is loaded.

**2. During Work:**
- Auto-save triggers every 30 tool uses (configurable; main session only — subagent calls skipped since v21.201.0)
- Delta extracted from L1 session log, summarized by the memory-delta skill, which Claude must run when the pending notice appears (since v21.188.0, once the session has loaded the skill the notice says to follow its steps without a new Skill call; after compaction it asks for the call again) (its delta-summarizer agents run on Haiku in the background; the notice comes once per turn — if you asked something Claude answers first and then saves, otherwise it saves first; after a skipped save it saves first), appended to `logbook.md`. Since v21.220.0 a background process the hooks start (`scripts/memory-worker.js`: PostToolUse save, SessionEnd, SessionStart leftovers) does this without the model, with `claude -p --safe-mode` Haiku summarizers; the pending notice reaches Claude only when that process failed or stalled (`memory-worker.json` records the failure), and then the skill runs as before
- Since v21.191.0 the L1 record leaves out compact summaries and meta text (skill bodies, command caveats, scheduled prompts), records a task notification as one `notice` line of its first worded text (200 characters at most), keeps messages you type while a turn runs (with a time just after the line before them, the typed time in `typedAt`, so a save in between does not skip them), and names the skill of each Skill call. Since v21.191.2 a tool call with a description (a Code Mode script, an agent) is recorded by that description, a call with no input (a wait for events) is not recorded, and a task notice leaves out the note the host adds to every notification. Extraction rereads only the part of a session's L1 after the prefix its last save already covered (`memory-index.json` `sessionDelta.<key>.committedL1`: file, offset, hash and time); a changed or rewritten file is read from the start.
- Auto-rotation when `logbook.md` exceeds ~23,750 tokens
- Behavioral rules live once in the managed project instructions block (kept in sync automatically); per-prompt `UserPromptSubmit` injects only runtime anchors (Node path, project root, timezone) and changing turn state (task evidence, goal changes, memory notices and logbook snippets)
- Project concept anchor: `project.md` loads at session start (above) and reaches each worker (subagent) when it starts; prompts do not repeat it
- Up to three logbook entries that share words with your message are added to it (see [Progress Board](#progress-board))

**3. Session End:**
- Every session with a message from you is saved when it ends, one that only asked questions included (v21.239.2): the full conversation is backed up (`.l1.jsonl`) and the final delta is queued for the summary in `logbook.md`.
- Every session start makes the project's `.crabshell` folder when it is missing, whatever the session is for, on every host; in a session that was already open when the plugin was loaded, the next message makes it (v21.239.1).
- The rules are written into `CLAUDE.md` (Claude) or `AGENTS.md` (Codex, agy) when a tool call, a shell command included, first changes a file of the project and none of its instruction files holds them. A session with only questions makes no such file (v21.240.0).

### What Happens in Codex

- SessionStart reads the same project memory and selected task, checks `AGENTS.md`, updates the managed rules block when the file already holds one, and appends `RULES` outside the 9,500-char memory budget only when missing or stale (with `additionalContextLimit: 5000` in `hooks/codex-hooks.json`, v21.205.0).
- UserPromptSubmit supplies runtime anchors and turn state (no repeated rules copy since v21.203.0).
- After Codex shortens the conversation, SessionStart gives the goal, the selected task, the memory and the names of the skills opened before, in any folder (v21.244.0; Codex takes no text from PreCompact and PostCompact). SubagentStart supplies worker rules, the parent session’s task when available and the prompts the parent session received, word for word (v21.243.0).
- Stop keeps the file changes this session made as progress evidence. An open discussion or ticket does not force another turn.
- Interrupt is registered but does nothing: no paused record is kept (v21.240.0). Changes seen in an interrupted turn wait for the next Stop.
- Use `crabshell:save-memory` for an explicit Codex session note. Codex does not invoke Claude's SessionEnd capture.

### What Gets Saved

```
.crabshell/memory/
├── logbook.md           # Active rolling memory (auto-rotates)
├── logbook_*.md          # Rotated archives (L2)
├── *.summary.json       # L3 summaries (Haiku-generated)
├── memory-index.json    # Rotation tracking & delta state
├── delta-jobs/          # Fixed delta inputs and attempt-specific summary files
├── counter.json         # Legacy counter for payloads without a session id
├── session-state/       # Per-session counter, L1 read position, loaded skills, turn record, doc-watchdog edits, path-advisory state, your messages for workers (v21.243.0)
├── config.json          # Per-project configuration
├── project.md           # Legacy description if present; canonical file is ../project.md
├── logs/                # Debug and refine logs
└── sessions/            # L1 session transcripts (*.l1.jsonl, auto)
    └── archive/         # Session logs not written for 30 days, moved unchanged
```

Since v21.185.0, text that is cut on its way into memory or into the model's context says so: `[… N chars cut]` where characters were dropped, `[… N more …]` or `[… N earlier … left out]` for lists. This covers commands and tool output in the L1 record, the queued delta, the SessionStart parts, memory snippets added to a prompt, and the logbook tail kept at rotation (its first line names the archive that holds the earlier part). A state file that cannot be parsed (`memory-index.json`, `best-answer.json`) is copied to `<name>.corrupt-<time>` before defaults replace it, and one written by a newer Crabshell is left as it is, with a line on stderr saying to update the plugin.

---

## Memory Rotation

When `logbook.md` grows beyond **23,750 tokens** (~95KB):
1. Current content archived to `logbook_YYYYMMDD_HHMMSS.md`
2. Last **2,375 tokens** kept as carryover
3. Haiku agent generates L3 JSON summary of the archived content

### Search Across All Layers

**Use slash command (recommended):**
```
/crabshell:search-memory auth
```

Add `--deep` to search the session logs too, archived ones included. It lists the newest log files first, five matches per file and how many more there are.

**Or ask Claude directly:**
> "Search memory for authentication related work"

---

## Progress Board

`/crabshell:progress` shows what the project has achieved and what is left, read from the project's own records: the D/T/H/I/K documents and their `INDEX.md` lists, existing P and W documents, `logbook.md` and its archives. Ask in your own words (how is the project going, what is left, why did this decision change) or run the command yourself.

Completing a discussion, ticket or investigation updates its status. The file stays in its original folder. Logbook rotation archives session history separately.

The board reads top to bottom in this order, and empty groups are left out (when `.crabshell/project.md` has a user-confirmed `## Goal`, a compact `## 프로젝트 목표` / `## Project Goal` header appears above the four groups, and `resume` includes the task's `Goal:` contribution line, v21.224.0):

| Group | What it holds |
|-------|---------------|
| Needs a decision | Work whose records disagree, or that names both who decides and what blocks it |
| Current work | In progress, waiting for a check, blocked, or only a file change seen; each with its next step |
| Works now | A recorded release, a passing check on finished work or a partial check on open work. Failed checks and work awaiting verification stay under Current work |
| What changed | Earlier and current decisions with their sources, and concluded discussions |

**What was read** shows coverage and warning counts. Open an item for the warnings and evidence that apply to it. A long board lists counts by group. Use `--page=N` for later pages, `--max-chars=N` to adjust the preferred page size or `--all` for every entry. Each entry stays together. `--json` returns the full lookup.

The commands (the skill runs them; by hand: `node <plugin>/scripts/progress.js <command> --project-dir=<project>`):

| Command | What it does |
|---------|-------------|
| `board [--since=YYYY-MM-DD] [--until=YYYY-MM-DD] [--release=VERSION]` | The board; with a date or release basis, only work changed in that range |
| `show <work>`, `history <work>`, `evidence <work>` | Open one item by name, ID or changed file path to see its details, dated history or source lines |
| `resume <work>` | The short text an AI gets to continue that work: for a discussion or its ticket the goals first (**Current Task**, below), then the record with the current decision, result, blocker, next step and sources |
| `correct <work> --value=TEXT [--base=ID]` | Record the decision as it now stands; `--base` names the evidence or earlier correction it replaces |
| `alias <work> --value=NAME` | Link another name, or another work ID, to this work |
| `unlink <work> --base=ID` | Undo a wrong link: a joined work ID, an alias, or one piece of evidence as `source:line` |

Common options: `--lang=ko|en`, `--json`, `--key=KEY` (a retry with the same key is stored once). Exit code 0 means done, 1 failed (or the saved change does not show when the item is read again), 2 bad usage. Reading never writes to disk; only `correct`, `alias` and `unlink` write, and each reads the item again and prints it.

### Where it is stored

```
.crabshell/progress/
├── index.json      # What was read from each record file; can always be rebuilt from the originals
└── changes.jsonl   # Corrections, aliases, unlinks and observed file changes; append-only, never rewritten
```

`index.json` is a cache: a damaged one is rebuilt, and one written by a newer Crabshell is neither read nor overwritten. `changes.jsonl` is the only original data here: a damaged or newer-format line is left as it is, and the board says how many lines it could not read. `/crabshell:clean-memory` looks only at `.crabshell/memory/`, so it never moves either file.

### Updating a project that already uses Crabshell

There is nothing to register or convert. Update the plugin the usual way for your host and open the project.

- The first board reads the existing documents and logbooks directly and writes nothing. It shows the past results it can find with their sources and says what it has not read.
- The first lookup preserves memory, pending saves, settings and original documents.
- Each session holds the work its agent is writing (v21.233.0). When the main agent writes a discussion or ticket document, the session holds that discussion and its tickets. Your words do not change it: a follow-up, an unrelated topic or a document number in a pasted text leaves it held. It moves when the agent writes a document of another discussion and ends when that discussion is concluded or abandoned. A worker's writes hold nothing.
- The held work arrives as **Current Task**: the project's goal, what this work is for, what it adds to the goal and how to tell that the whole is done come first, then your constraints from the discussion, the current decision, the unfinished tickets and Out of Scope. The detail items stay in the discussion file it names (v21.241.0). Text that does not fit is left out by whole lines, with the number of lines left out and where to read them. It is sent once and again only when it changed.
- An item you name by its ID or its whole title (whole words; a title may be spaced differently) is added once as **Named Item**, for reference only. Part of a title, a file path, or an ID inside a path names nothing; those prompts get the logbook snippets alone. With nothing held, asking to continue holds the item you last named. A document marked `done`, `verified`, `concluded`, `abandoned` or `closed` is not selected by its title; name its ID, or look it up with `progress show`.
- Even when you name a task, the prompt hook searches for relevant logbook entries. Task text and the snippets each get up to 2,000 characters, with 3,500 characters shared. For example, a 1,900-character task leaves at most 1,600 for up to three snippets. The hook adds at most 32,768 characters overall. Entries that did not fit remain available for later prompts. Entries are ranked by the whole words of your message, also without their Korean particle: "DB?" finds "DB는", and "배포는 언제 하기로 했지?" finds the entry on "배포는". A Korean word starts with its stem, so "배포했어?" finds "배포" too. A thank-you brings an entry when one holds that word (v21.240.0). Only messages you typed bring entries, not task reports or another session's messages; an entry another window wrote after your session started comes up when you ask about it (v21.239.3).
- Session start and compaction carry the held work. A worker gets it, and the compaction's document list narrows to it, only in a turn about it: you asked to continue, you named one of its items, or the agent wrote one of its documents. Session start and compaction keep project constraints while leaving out unrelated history. A start after `/clear` skips the held work.
- Session start lists the open discussions (ID and title) once, and again after compaction, never on a prompt. When none is open, it names instead the closed discussions whose leftovers no discussion has taken up (v21.234.0). When the list does not fit it is left out whole, with where to read it.
- The index is updated after memory is saved and right after a document is written (see Hosts below), so the lookup stays on after the agent edits a discussion or ticket. Until the index exists, every one of these hooks stays as before.

### Going back to an older version and updating again

An older Crabshell ignores `.crabshell/progress/`; documents and logbooks keep working, and what it records is picked up when you update again. Corrections made on the new version stay in `changes.jsonl`, but the older version does not apply them. If the record a correction replaced was deleted in the meantime, the board says the original cannot be found (원문을 찾을 수 없습니다): the correction is kept and is not shown as checked.

When two corrections disagree or an original decision changes after a correction, **Records disagree** appears on the board and in the resume text. Use `correct` with the agreed value. Repeat `--base=ID` for each correction the new value replaces. To adopt one side, replace the other with the same value. The command prints the change ID after saving. You can also name a specific source as `--base=path:line`.

### Hosts

| Host | Board | Index updated | Work with no documents |
|------|-------|---------------|------------------------|
| Claude Code | `/crabshell:progress` | After each memory save is finalized, and after a Crabshell document is written once the project has an index (v21.233.0) | Dated notes can identify work by title or explicit subject. The board shows recorded decisions, changes and pending checks. Other excerpts remain unconfirmed |
| Codex | `crabshell:progress`, which runs the copy bundled with the installed plugin (`codex-skills/progress/scripts/progress.js`) against the active project | After `crabshell:save-memory`, and after a Crabshell document is written once the project has an index | Files a successful tool call changed are kept per session and stored as **Change seen** when the turn ends; those of an interrupted turn are stored at the next Stop |
| Antigravity CLI (agy) | The same `skills/progress/SKILL.md` that Claude Code uses | After its Stop writes a session record, and after a Crabshell document is written once the project has an index (v21.233.0) | As on Claude Code, from the Stop record in the logbook |

On every host the prompt and session start draw on the same records as the board, so the board and the AI read the same evidence. Claude Code and Codex also add the held work after compaction and, in a turn about it, when a worker (subagent) starts; agy has neither hook.

---

## Slash Commands

All available skills (slash commands):

### Memory Management

| Command | What It Does |
|---------|-------------|
| `/crabshell:save-memory` | Trigger an immediate memory save |
| `/crabshell:load-memory` | Reload memory context (useful after manual edits or compaction) |
| `/crabshell:search-memory keyword` | Search past sessions across L1/L2/L3 layers. Flags: `--deep` (session logs too, archived ones included), `--regex`, `--context=N`, `--limit=N` |
| `/crabshell:clean-memory` | User-only (`disable-model-invocation: true`, v21.204.0; hardened v21.205.0): lists unused files, `.bak` copies, and finished `delta-jobs/` folders in `.crabshell/memory/` without changing anything (keeping live `.lock`/`.tmp`/`.steal` files); after your confirmation (`확인` / `--confirm`), acquires `.memory-index.lock`, moves them to `.crabshell/backup/<timestamp>/memory/` without deleting (continuing past per-item errors with a moved/failed summary), and moves session logs unused for 30 days to `sessions/archive/` |

### Project Progress

| Command | What It Does |
|---------|-------------|
| `/crabshell:progress` | The progress board (what needs a decision, current work, what works now, what changed), one work item's detail, history, evidence or resume text, and fixing a wrong link when you ask. Reading writes nothing. See [Progress Board](#progress-board) |

### Structure for the Reader

| Command | What It Does |
|---------|-------------|
| `/crabshell:structuring` | The order for anything a person will see or read: their tasks, what belongs under what, what stays, reading order, their words, the lists to show before building, and who checked it. Opens by itself when the work matches |

### Structured Work (D-T Documents)

| Command | What It Does |
|---------|-------------|
| `/crabshell:discussing "topic"` | Create or update a Discussion document (D); its `## Out of Scope` holds only what you excluded, and an exclusion the agent thinks of is a question to you (v21.246.0). For work that must match a reference, its criteria name what in the result must match and what must be kept, not that a comparison is made (v21.247.0). Only when the why, success or out of scope is missing, it first fills them from what you already said, then asks only about what is still missing, one concrete question at a time, and shows a summary to confirm (v21.210.0) |
| `/crabshell:ticketing D001 "title"` | Create a ticket under the confirmed discussion, starting with `D001_T001`; with a `**Tickets:**` block in the discussion Plan, one call creates all its tickets and fills the discussion's Related cell (v21.228.0) |
| `/crabshell:planning P001` | Append a log entry to an existing plan document (P) |
| `/crabshell:investigating "topic"` | Run a multi-agent Investigation (I) |
| `/crabshell:hotfix "description"` | A small change: writes a hotfix (H) document — problem, fix, the skills it uses, how it is checked — right before the edit, then the fix goes ahead (v21.212.0); `/crabshell:hotfix H001` appends a log entry |

### Workflows

| Command | What It Does |
|---------|-------------|
| `/crabshell:verifying` | Direct-use verification and the Verify flow: one review lists every issue, the advisor decides the fixes, workers apply them in one round, a separate reviewer checks the combined result, and the parent reports (rewritten v21.193.0; one-pass flow v21.221.0; expected-behavior criteria v21.231.0; expected results, documents and notes v21.232.0; goal first v21.239.0; who looks first v21.246.0; known differences from a reference are corrected before it, v21.247.0; the whole original and the whole result are counted or measured together, v21.248.0) |
| `/crabshell:starting-over` | Start work over whose way of making you rejected: a new worker in a new folder that holds only accepted parts and originals, then the accepted files back into the project. The agent opens it by itself when you reject the way. See [Starting Over](#starting-over-when-you-reject-the-way) (v21.246.0) |
| `/crabshell:making-skills` | Write a new skill, or add the steps that must not be skipped to one you have. In our trials the agent opened it by itself on Claude, Codex and agy when asked for a skill; when it does not, call it by name. See [Making Skills](#making-skills) (v21.248.0) |
| `/crabshell:finding-special-cases` | List edits that fix only the case that showed a problem — a literal appended to a condition, a branch that returns the name it tested, an item added to an exception list, a two- or three-name path pattern — in the working tree (`--diff`) or under a path (`--all`), then judge each: the assumption that broke, every place it holds, fix or keep (v21.213.0) |
| `/crabshell:finding-dead-code` | Find what the project no longer uses — files, functions, exports, branches, fields, config keys, tests, check scripts, fixtures, CI steps and docs — from the entry points it declares, in any language, with evidence per item; removes them with their tests and doc mentions when you say so (v21.194.0) |
| `/crabshell:codex-delegation` | Guidelines for delegating tasks from Claude Code to Codex via `/codex:rescue` (relocated from per-turn injection in v21.203.0) |
| `/crabshell:status` | Checks this project from Claude or agy: plugin version, memory index, tool-call counter and the `.crabshell/` document folders, each marked ✓, ! or ✗. The Codex skill `crabshell:status` is a different check: it runs a doctor that reports the live Claude Code CLI and Codex CLI states (installed, activated, trusted, behavior-verified, degraded, drifted, unsupported) |
| `/crabshell:lint` | Run Obsidian document lint checks (orphans, broken wikilinks, stale status, missing frontmatter, INDEX inconsistencies) |
| `/crabshell:search-docs query` | BM25 full-text search across all D/P/T/I/H/W/K documents — ranked results with title/tags/id/body field boosts |
| `/crabshell:knowledge "title"` | Create a K-page (verified fact or operational tip) in .crabshell/knowledge/; or `/crabshell:knowledge K001` to view |

### Setup & Claude Cleanup

| Command | What It Does |
|---------|-------------|
| `/crabshell:setup-project` | Write or update `.crabshell/project.md`: the 2-3 sentence concept and the optional user-confirmed `## Goal` section (4 paths: establish, crystallize, redefine, add derived goal, plus refusal recording and optional linking of open D/T/H/I documents, v21.224.0) |
| `/crabshell:clean-claude` | User-only (`disable-model-invocation: true`, v21.203.0; hardened v21.205.0): inspects global `CLAUDE.md` and `rules/*.md` under `CLAUDE_CONFIG_DIR` (or `~/.claude`) and proposes a keep/remove split in a temporary file; after your confirmation (`--apply <path>`), backs up originals and `settings.json` to `<config>/crabshell-backup/<timestamp>/` on every run (creating `settings.json.bak` only once without overwriting it), writes the cleaned files, and merges `"autoMemoryEnabled": false` + deduplicated `permissions.deny` (`Edit(~/.claude/...)`, or `Edit(//.../...)` when `CLAUDE_CONFIG_DIR` is set) while preserving all other keys and leaving auto memory untouched |
| `/crabshell:clear-claude-memory` | User-only (`disable-model-invocation: true`, v21.203.0): lists Claude Code's built-in auto memory folders (`<config>/projects/*/memory/`) and file counts without modifying anything; after your confirmation (`확인` / `--confirm`), moves only those folders into `<config>/crabshell-backup/<timestamp>/memory/<projectFolder>/` without deleting files and without touching `.crabshell/memory/`, `<config>/memory/`, or session `.jsonl` files |
| `/crabshell:sync-hosts` | Check cross-host sync status (`--status`), toggle automatic `SessionStart` background upgrades (`--enable` / `--disable` in `~/.crabshell/config.json`), or preview (`--dry-run`) or run (no option) a manual upgrade across installed agy and Codex copies without touching `~/.claude/plugins/cache/` (v21.225.0); `--force` also reinstalls a host that already has this version. The automatic upgrade runs only from an installed plugin (v21.240.0). Both also give Codex a [tool output limit](#codex-reads-only-part-of-a-long-file) when none is set (v21.250.0) |
| `/crabshell:install-agy` | Install this Crabshell into Antigravity CLI (agy) with its memory, rules and document guard; validates manifest and `hooks.json`, refuses downgrades without `--force`, verifies installed version/hooks, and rolls back automatically on failure (v21.225.1) |
| `/crabshell:install-codex` | Legacy/development bridge into Codex locations that locks and refreshes an installed `crabshell@crabshell-repo` native plugin first unless `--bridge-only` is passed, guarding against downgrades and third-party skill links (v21.225.1). Also sets `sandbox_mode = "workspace-write"` in `~/.codex/config.toml` when missing, so `codex exec` without `--sandbox` can write (v21.221.1), and the same [tool output limit](#codex-reads-only-part-of-a-long-file) as the sync (v21.250.0) |

> **Tip:** For basic memory operations, you can also just ask Claude directly (e.g., "save memory now", "search memory for auth").

### Codex Bundled Skills

For new planned work, use `crabshell:discussing` to write or update the discussion's `## Plan`. Once you confirm it, use `crabshell:ticketing` with that same discussion. For example, the first ticket under `D001` is `D001_T001`. Use `crabshell:planning` only to append a log entry to an existing P document.

Installed Codex skills are invoked by name, including `crabshell:setup-project` (v21.224.0), `crabshell:sync-hosts` (v21.225.0, junction-safe wrapper), `crabshell:load-memory`, `crabshell:save-memory`, `crabshell:search-memory`, and `crabshell:status`. `crabshell:finding-special-cases` runs `special-cases.js` from its own skill folder (v21.213.0), and `crabshell:starting-over` runs `start-over.js` from its own (v21.246.0). `crabshell:making-skills` holds the same text as on Claude (v21.248.0). `crabshell:progress` runs `progress.js` from its own skill folder with `--project-dir` set to the active project. Document launchers (`scripts/codex-docs.js`) accept optional `--goal="..."` on D/T/H/I and automatically inherit the discussion's `Goal:` line on tickets when omitted (v21.224.0). Memory and document launchers resolve from the installed plugin and target the active project, so the project does not need its own `scripts/`. Document launchers require an absolute `--project-dir`. SessionStart loads shared memory and the selected task. When only a legacy project description exists, it copies that file to the canonical path without deleting the original.

---

## Document System (D-T)

Crabshell includes a structured document system for organizing complex work.

### Document Types

| Type | Name | Purpose |
|------|------|---------|
| **D** | Discussion | Explore a topic, capture decisions, frame the problem, and carry the plan in its `## Plan` (how it will be built — confirmed by you before tickets); a decision changes its Intent Anchor, Out of Scope or Plan at once, and it closes only after its `## Closing Check` accounts for every goal, log entry and ticket (v21.214.0). One discussion is open at a time, and it is closed after one round — every ticket worked and its verification recorded — whether or not everything got done: each row left undone says why and how to do it next time, and a new discussion takes those rows over (v21.234.0) |
| **T** | Ticket | Specific work item under a Discussion (`D001_T001`): its part of the plan in `## Implementation Details` (every file it touches; others are blocked, v21.214.0), numbered criteria (`AC1:`) each requiring a recorded action, observation and current pass before verified, and the result compared with the Discussion in `## Intent Fidelity`; `## Worktrees` records each git worktree a worker uses, asked about when the discussion's tickets all end (v21.215.0) |
| **P** | Plan | Existing plans only — new plans go into the Discussion's `## Plan` |
| **I** | Investigation | Independent multi-agent research on a topic; closed (`concluded`) once its Conclusions answer its Questions (v21.214.0) |

### Hierarchy

```
D (Discussion, carries the plan) → T (Ticket)
I (Investigation) — independent, not part of the D→T chain
Existing P (Plan) and H (Hotfix) documents stay readable and searchable
```

- A new ticket under a Discussion with no plan, or with empty Implementation Details, is blocked (the Codex document tool refuses it too); a ticket cannot be marked verified while its Intent Fidelity table is empty.
- A Discussion is concluded by an explicit status change after its Closing Check. Since v21.234.0 only one is open at a time: a new one is refused until the open one is closed, a discussion whose round is over takes no new ticket, and `discussion "title" --from=D001` starts the next one with what was left (a `## Carried Over` table). Since v21.236.0 the [User] constraints of a discussion made before 2026-12-06, which may hold your words as you said them, are not copied into the new one: one line points to them. For existing plans the old cascade still applies: all Tickets verified → Plan done → linked Discussion concluded.
- Documents are stored in `.crabshell/` (local only, not committed to git).
- Each document has a log section that tracks all work done against it.

### Iterative Improvement

While tickets are still being worked, a new request or a changed decision goes into the open discussion: update its Plan with `/crabshell:discussing D001`, confirm it, and create the added tickets with `/crabshell:ticketing`.

The round is over when every ticket is done, verified or abandoned and its verification is recorded. That discussion takes no new ticket. Close it, whether or not everything got done, and carry the rest over:

1. Fill `## Closing Check` with a row for every Intent Anchor item, carried-over item, log entry and ticket. A row left undone says `Why not done` and `Next time`; it needs no decision from you.
2. Clean up each git worktree its tickets record, or keep it with `keep: user: <decision>, <YYYY-MM-DD>` on its `## Worktrees` line.
3. Set the discussion to `concluded`.
4. Start the next one with `/crabshell:discussing "title"`, which runs the `discussion` command with `--from=D001`. The rows left undone arrive in its `## Carried Over` table. Confirm its Plan and create its tickets there.

When automatic host sync is off, rerun the Codex or agy installer after updating to refresh skills and remove retired links. Cleanup checks that the link points to the matching skill in a verified Crabshell plugin.

### One-Pass Tasks

A small change (a few lines in one or two files, no hook, guard or gate code) gets a hotfix: `/crabshell:hotfix "description"` writes an H document with the problem, the fix, the skills it uses and how it is checked, opens those skills, makes the fix at once, then records the check and marks it done (v21.212.0). Larger one-pass work is planned in a discussion (a short Plan you confirm) with one ticket. `/crabshell:hotfix H001` appends a log entry to an existing H document. The former `/crabshell:light-workflow` skill was retired in v21.112.0 — existing W worklogs under `.crabshell/worklog/` remain readable history and no longer block Stop (v21.203.0). `scripts/codex-docs.js` creates D/T/I/K documents (v21.203.0) and H again with a required `--skills` (v21.212.0); since v21.228.0 the Claude and agy skills create D/T/H with it too (one call: ID, body, INDEX row), and `tickets --parent=D###` creates a Plan's `**Tickets:**` block at once.

---

## Core Philosophy

Crabshell supplies the same core task and evidence rules through each host's native hooks. Claude also synchronizes its managed project rules; Codex receives native hook context and uses project AGENTS.md guidance. You do not need to make one host launch the other.

### Internal Understanding
Claude builds an internal five-field task contract before implementation (v21.206.0): the original request, required outcomes, non-goals, observable success, and blocking unknowns. It continues through discoverable or non-blocking uncertainty and asks only when a destructive/irreversible action, outside-workspace change (the new folder of a new start excepted, v21.246.0), external installation, or undiscoverable product choice requires user authority.

### Direct-Use Verification
Verification is using what you built the way its user would (`skills/verifying/SKILL.md`):
- Start where the user starts. Play the requested sequence, use the visible controls and inspect the resulting screen, or run a tool with its real input and open the output. Read the delivered report without the author's notes and check its answer against the source. One run can cover several outcomes.
- Record an action and its observable result, for example `AC1: Saved Mango and reopened the app → Mango appeared with its original text → pass`. If the app cannot run, record what prevented the check and how to try it next time. Keep the ticket at `done` and include the gap in the Closing Check.
- Start a correction with the same criterion number. Use `AC1: Reopened the app → list was empty → fail: lost note` or `AC1: left: why: no device available; next: reopen on a phone`. Notes outside the record do not change its verdict. A plan departure keeps the ticket at `done` until you approve it. Your yes is recorded in the last cell of its `## Intent Fidelity` row, at its start or after `;`, as `approved by user: <what>, <YYYY-MM-DD>`. A refusal, a pending answer or another agent's report is no approval.
- For a numeric requirement, check the requested property on the requested object in actual use. The length of a receipt says nothing about the length of an ID that was never shown.
- When the request is to fix a problem, make the problem happen yourself before reading the code.
- Write down the goal of the request first, as one yes/no question (can its user now do what they wanted the result for?), then the expected result, for this request only: the ticket's numbered criteria and the Intent Anchor items and Plan decisions it touches, or what the request says must be there; the project goal only tells what it is for and what is left out. For a program it is what it must do; for a document or slide, what its reader must get and which facts and numbers must be right. Expected results that need judgment become yes/no questions with a passing answer and evidence before the review, and the re-check uses the same list. A defect is the goal missed, even when every criterion passes, the expected result missing, something that stops or spoils it (for documents and slides: a number or fact that differs from its source, a chart comparing the wrong things, a sentence whose fact or conclusion changes with how it is read, a missing item, overflow or overlap), a break in something the change touches, a failing judgment answer or a failed ticket check; everything else is a note for the report, never offered as work (v21.232.0), and so is an error that did not come up during the check and almost never will, when preventing it would make the system heavy. The report starts with whether the goal is reached (v21.239.0).
- The parent looks first, with one exception: a result judged by eye (a model, picture, animation, effect or screen) that you sent back before, or whose way of making was changed. There someone who neither made it nor directed the making looks first. They get your own messages about it and the original, put the whole original and the whole result together, count or measure the same things in both (v21.248.0), may name differences that are not on the list and may answer that every candidate falls short. A shortfall that is still in the result, also one the maker wrote down, is a missed goal and is never handed over as done with a note. On a host that cannot start another worker the parent looks itself, and the report says that nobody independent has checked it (v21.246.0).
- Review the requested changes once and list every issue before fixing anything. The advisor decides how to address the list. The parent keeps related fixes together and can assign independent groups in parallel when that saves time overall. A separate reviewer checks the combined result once across the original scope. The parent reads the evidence and reports.
- No second round: an item that still fails is reported with its cause; newly found defects are reported and recorded as work waiting for the user's decision, not fixed; notes stay in the report. A small fix, or a host that cannot start workers, is fixed and re-checked once by the parent, which says so (v21.221.0).
- Report what you tried and what you saw, with screenshots or output, and name what only a person can judge.

### Parent-Owned Orchestration
Start straightforward work directly. For complex work, use the relevant skill and project evidence to choose what to tackle first. For example, a performance change needs a representative workload and an unchanged result. Prepare the workload while investigating independent issues, and keep competing heavy jobs out of the timed run.

The parent can divide independent work when the time saved outweighs setup, handoff and integration. If new evidence changes which work holds up completion, adjust the remaining assignments. This adds no planning form, check or wait. The parent keeps the goal in view whenever it hands out work (the project's and the discussion's: what you should be able to do in the end): the parts together must reach it, and working in parallel or fast never shrinks what gets looked at or tried. When the work is to find or choose something, only what plainly cannot serve the goal is left out beforehand. What comes back is material, and reaching the goal with it is the parent's job. A brief names the task, what you fixed, non-goals, sources, write scope and expected observation. Telling a worker the goal is the parent's call: it helps one that has to choose something itself. A method or form the parent chose is a suggestion: the worker may replace it within that scope when it misses the goal, and says why. A worker looks once per batch of changes at what it makes for people to see (v21.239.0), so also again after it corrected something (v21.247.0). Exploration and review are read-only. Workers do not fan out.

Completion remains with the parent. A worker's `done`/`PASS`, agent count, or spot-check is not decisive evidence; the parent resolves named references, inspects the resulting diff, runs the Verify flow and reads the reviewer's outputs, screens and logs, checks forbidden side effects, and reports the observed gap.

### Starting Over When You Reject the Way

What you say about a result decides what happens to it (v21.246.0):
- "Don't sculpt it from a block, start from the accepted base." You reject the way it was made. The agent leaves that result alone and starts over, the first time you say it.
- "The left sleeve is 2 cm too long." This is a small flaw, and it is fixed in place.

When your words could mean either, the agent asks one question. When you reject only one part, only that part starts over.
To start over, the agent opens the `starting-over` skill (in Codex `crabshell:starting-over`) and runs one command. You can also call the skill yourself with `/crabshell:starting-over`.

```bash
node "/path/to/crabshell/scripts/start-over.js" --project-dir="/path/to/project" --to="/path/to/project-2" --keep="accepted/base.obj;originals;AGENTS.md" --rejected-files="old/sculpt.py;old/renders" --goal="what to make" --start="what to start from" --rejected="which way, and why" --first="the first part"
```

1. **A new folder outside the project.** It holds only what `--keep` names, with its own git repository (one commit) and its own `.crabshell`. The rejected files, the old git history and the records of the old attempts are not in it. The command refuses to start when a file named in `--rejected-files` is among the kept ones (`none` when there is no such file). In the project the rejected files stay where they are, neither moved nor deleted.
2. **`BRIEF.md` for the new worker.** It says what to make, what to start from, which way was rejected and why, and which part to make first. Your own messages are added word for word when the worker is started; the old ticket and records are not named.
3. **What to look at before a worker starts.** The old folder's path is changed to the new one in text files. The command lists lines that name a file which did not come along, files that still hold the old path, zip, gzip and zstd files, which it does not search, lines that lead back to the old folder, and links and records it left out. It refuses a file that equals a rejected one, also when it comes in through a link.
4. **A new worker makes the first part and stops.** It is never the old conversation, which still holds the rejected way. The agent looks at how that part was made before the rest is made. The command prints how to start a worker with Codex, Claude, agy and Orca.
5. **The accepted files come back.**

```bash
node "/path/to/crabshell/scripts/start-over.js" --project-dir="/path/to/project" --return="/path/to/project-2" --files="accepted/fringe.obj;tools/make_fringe.py"
```

It copies the named files back, puts the project's path back into them and keeps what was there as `.bak`. When one of these files changed in the project since the start, nothing is written and the file is named. The new folder stays until you say to delete it. What the way back needs is kept in `.crabshell/start-over/` of the project.

The new folder does not lock the old one: a worker that knows the old path can still open it. More under Limits in CHANGELOG 21.246.0.

### Making Skills

Every Crabshell skill has a `## Must Do` list near its top: one to five steps that an agent tends to skip, each with what it leaves for you to open (v21.248.0). When you want to know whether a skill was followed, open what the steps left.

What a step says decides whether it helps:
- "Compare the new lines with the reference lines." The agent holds one line against one line, and each looks fine.
- "Put all our lines of one scene and all the reference lines of that scene together, count in both what was asked to match, such as how many open the same way, rewrite where our share is clearly higher, and count again." A habit that runs through all the lines shows up and is corrected, and what you want different from the reference stays.

Your own skills are not part of the plugin, so an update does not change them. Ask for it in your own words, or call `/crabshell:making-skills` (in Codex `crabshell:making-skills`):
- "Make a skill for writing our product pages." The agent writes the skill with such a list and tries it once in a fresh session or worker.
- "Add the steps that must not be skipped to my deploy skill." The steps come from the skill's own text, and a step that is new is named to you. A copy, `SKILL.md.bak`, stays beside a file git does not track.

A skill also has to be read whole before its steps can be followed (v21.249.0). "Open the document that fits the problem" let the agent take a part of them. `making-skills` now names the files every job needs by their path in the first step, says where the work starts, and puts what is fixed and what is free on separate lines. It tries the skill on the model that will use it and counts from the session record how much of each file the model was shown.

A skill that is only looked up, such as a list of commands, needs no such list. Skills that someone else updates are left as they are, because the next update would overwrite the change.

### Where These Rules Are Kept

These rules are kept in `CLAUDE.md` or an existing `AGENTS.md` on Claude, and in `AGENTS.md` (or `GEMINI.md`) on Codex and agy. While that file holds none, or on Codex and agy an older copy, each session receives them at its start.

---

## Hooks

The plugin uses Claude Code hooks to run automatically:

| Hook | Script | When It Runs | What It Does |
|------|--------|-------------|-------------|
| `UserPromptSubmit` | `inject-rules.js` | Every prompt | Adds runtime anchors, pending memory notices, changed goals, current task evidence and relevant logbook snippets. Anchors repeat only when changed or after compaction in sessions with an ID. To avoid repeats, `session-state/<key>/injected-snippets.json` names the logbook entries this session holds: delivered snippets, those its start or compaction carried and the summaries of its own conversation (v21.239.3). Behavioral rules live in the project instruction file (no per-turn rules checklist copy or `CODEX_DELEGATION` since v21.203.0; Codex delegation moved to `skills/codex-delegation/SKILL.md`); the first prompt of a session, whatever it says, makes the memory files and drops a stale delta queue; no prompt writes the rules file (v21.240.0). Since v21.154.0 the per-turn block is suppressed on queued messages in the same turn (Claude `prompt_id`, Codex `turn_id`), and text the user did not write (another session's message, task reports, pasted text next to the user's own words) brings no snippets and triggers no emergency stop. The memory notices (pending save, archive summaries) go on the turn's first prompt only: answer first when you asked something, otherwise start with the save; after a skipped save, the save comes first. Snippets are the logbook entries that share whole words with your message (two characters or more, also without a Korean particle), ranked as the document search ranks documents; nothing judges whether the message is a question, an order or thanks (v21.240.0). A message you type with a reset keyword (`아시발멈춰`, `BRAINMELT`) gets only the diagnostic reset: Claude stops its work, reads the project's rules file, checks the recent turns and tool outputs against it, and then names the broken rule without excuses or says plainly that none was broken (v21.242.0). Three-field response ending and pressure texts retired v21.113.0 (I083) |
| `UserPromptExpansion` | `adapters/claude/prompt-expansion.js` | A /command the user typed, before it reaches the model | Records the typed skill or command for this prompt, so the work gate counts it as opened (v21.184.0); prints nothing |
| `SessionStart` | `load-memory.js` | Session begins (also after compaction) | Loads the confirmed project goal first (or a one-line non-blocking startup note on brownfield projects with discussions until confirmed or declined, v21.224.0), project memory, the selected task and recent history (both since v21.239.2; a part that does not fit the 9,500 characters is named); legacy-only descriptions are copied without overwriting existing data. Since v21.227.0 (D230), `source: "resume"` omits static/bulk sections already loaded at conversation start (`project`, `previous`, `recent`, `knowledge`, `digest`) and unchanged goal/task snapshots while retaining another session's unreflected log, pending notices, and changed goals/tasks. On resume, two reminders appear together only if memory or task text remains after trimming. Notices alone do not trigger them. On startup, shows any one-time cross-host sync notice and triggers detached background `sync-hosts.js` once per new installed version when `~/.crabshell/config.json` sets `autoSyncHosts: true` (v21.225.0). After compaction (`source: "compact"`) it clears this session's `prompt-dedup` state (v21.227.0) and the list used by memory notices. It keeps the skills opened in this session for the work gate and logs the compaction (`core/post-compact-effects.js`) — Claude has no PreCompact/PostCompact hooks since v21.125.0 because their output reaches no model. Since v21.155.0 Claude SessionStart also rewrites the managed rules block in `CLAUDE.md` or an existing `AGENTS.md` when it differs from the installed rules. Since v21.186.0 `/clear` (`source: "clear"`) leaves out the unreflected replies of the conversation just cleared, and a resumed session leaves out its own. |
| `SessionStart` | `session-rules.js` (`--part=1`, `--part=2`) | Session begins, `/clear`, compaction | Sends the working rules while the project files Claude reads (`CLAUDE.md`, `.claude/CLAUDE.md`, an `AGENTS.md` they import, or `AGENTS.md` alone when neither the project nor a folder above it has a `CLAUDE.md` or `CLAUDE.local.md`) hold no Crabshell rules, current or older; Claude Code reads them before these hooks run (v21.239.2). Two commands, because Claude Code passes the text of one command whole only up to 10,000 characters. A resumed or forked conversation still holds them and gets nothing. Writes no file |
| `PreToolUse` | `adapters/claude/pre-tool-use.js` | Before every tool except Read, Grep and Glob (since v21.153.0) | One process runs every guard in order, each loaded in its own try/catch (a failing guard is skipped; the check runner is `core/dispatch.js`, shared with Codex). Guards are routed by the call's shape — a shell call or a file write — whatever the tool is named (v21.153.0): `path-guard`, `web-guard`, `docs-guard`, `log-guard` and `work-gate`. Check-watching guards (`rerun-guard`, `overlap-guard`, `resource-guard`, `pending-inputs`, `verification-gate`, `declaration-before`) and `commit-reminder` were removed in v21.193.0. Denies with exit 0 + `permissionDecision: "deny"` listing every reason (v21.125.0) |
| `PostToolUse` | `adapters/claude/post-tool-use.js` | After every tool use | One process: `counter` (auto-save + delta extraction at interval, default 30, main session only — subagent `agent_id` calls skipped since v21.201.0 and `saveCountSkipTools`, default `["Poll"]`, skipped since v21.205.0), `rules-file` (file writes: while no file Claude reads holds the rules, writes them into `CLAUDE.md` or an existing `AGENTS.md`, v21.240.0), `doc-watchdog` edit count (file writes; subagent `agent_id` calls skipped since v21.201.0), `rule-source-notice` (file writes adding rules to a rule file or a `[Project]` line not in the project's sources, v21.189.0; Claude auto-memory branch removed v21.203.0), `special-case-record` (file writes, queues one-case edit candidates for the PostToolBatch notice, v21.213.0), `skills-loaded-record` (Skill, a subagent's Read of a SKILL.md since v21.213.2, and the main agent's Read, kept only to name the file after a compaction, since v21.244.0; since v21.249.0 a skill in any folder, and one a shell command such as `cat` printed; records loaded skills via `core/skill-flag.noteSkillLoaded`, a subagent's in its own state file; `skill-tracker.js` deleted v21.203.0; renamed from `skills-loaded` in v21.213.0), `worktree-record` (shell calls, Agent/Task and ticket INDEX writes: queues a new git worktree or the cleanup question for the PostToolBatch notice, v21.215.0), `path-advisory` (non-write, non-shell reads reaching another project's `.crabshell`, v21.125.0; once per session and target project since v21.202.0), and `home-path-notice` (after a successful `git commit` whose added lines hold the home folder path, v21.186.0) Since v21.228.0 (D231) a successful `scripts/codex-docs.js` call (also behind `cd` or `VAR=val` prefixes) records each document path the tool printed on its own line as this session's work document (doc-watchdog), so the work gate lets the next edit through. |
| `PostToolBatch` | `adapters/claude/post-tool-batch.js` | Once after each batch of tool calls, before the next model call | Shows the one-case edits PostToolUse queued, one line per prompt. Since v21.215.0 it shows the queued worktree notices too (`core/worktree-notice.js`). |
| `Stop` | `completion-controller.js` | Turn completion boundary | Never blocks because of open work or an interruption. By default interactive Claude checks every user-started answer once, including chat replies with no tool calls. Empty answers are skipped. See `best-answer.js` below. Since v21.179.0 every block and notice a hook sends is recorded after the output; see Guard fire record. |
| `SubagentStart` | `subagent-context.js` | When a subagent starts | Sends the root anchor, worker contract and full checklist first, followed by project concept, confirmed goal and the parent session's selected task when available. Since v21.243.0 your own messages of the session follow, word for word; one that does not fit is named with the file that holds it whole. Since v21.246.0 notices Orca types into the session are not among them, and the subagent is told not to patch a result when your latest message about the work rejects the way it was made. To stay within 9,500 characters, it shortens the concept, parent task and goal in that order. The plugin's memory summarizers skip this context. |
| `SessionEnd` | `counter.js final` | A session with a user message ends | Creates final L1 backup and extracts remaining delta, for question-only sessions too (v21.239.2) |

The hooks need Node.js 18 or later. Hook launchers invoke Node directly; `scripts/find-node.sh` is a fallback utility. Since v21.125.0 one tool call starts at most two Claude hook processes (Edit 10 → 2, Bash 6 → 2, Read 3 → 1); since v21.184.0 each batch of tool calls adds one more (PostToolBatch); each guard script still runs alone for tests. While the dispatchers run their checks, anything a module prints goes to stderr, so the host always reads one JSON object.

### Codex Hook Surface

| Hook | Script | When It Runs | What It Does |
|------|--------|-------------|-------------|
| `SessionStart` | `adapters/codex/session-start.js` | Session begins | Shared memory and the selected task, preserving legacy-description copy when needed; judges `AGENTS.md`, updates a managed block that is already there, and appends `RULES` outside the 9,500-char memory budget only when missing or stale (`additionalContextLimit: 5000`, v21.205.0); after a compaction (`source: "compact"`) it sends the goal, the selected task, the memory and the skills opened before, every time (v21.244.0); since v21.227.0 (D230) `source: "resume"` omits static bulk sections and includes the two reminders only alongside retained memory; on startup, consumes any one-time host sync notice and spawns background `sync-hosts.js` once per new installed version when `autoSyncHosts: true` (v21.225.0), on Windows outside the hook so that Codex does not end it (v21.243.1; time limit 30 s) |
| `UserPromptSubmit` | `adapters/codex/user-prompt-submit.js` | Every prompt | Runtime anchors, turn state and task evidence and related logbook snippets (no per-turn rules checklist copy since v21.203.0); the first prompt of a session makes the memory files |
| `PreToolUse` | `adapters/codex/pre-tool-use.js` | Matching local file/shell tools | Applies shared memory path policy (`core/path-policy.js`, blocking shell, Write/Edit, and `apply_patch` writes into another project's `.crabshell/` or `logbook.md`, v21.203.0, v21.205.0); docs-guard and work-gate (v21.212.0); when the call is not denied, the special-case notice as `additionalContext`, one line per turn (v21.213.0); log-guard (v21.214.0) |
| `PostToolUse` | `adapters/codex/post-tool-use.js` | After tool calls | Tracks successful project file changes for this session, records what the work gate reads (v21.212.0) and queues one-case edit candidates from `apply_patch` (v21.213.0). Writes missing rules into `AGENTS.md` when a file of the project is changed (v21.240.0). Since v21.228.0 (D231) it records every document a successful `codex-docs.js` call printed on its own line (not output of chained commands or failed calls). |
| `PostCompact` | `adapters/codex/post-compact.js` | After compaction | Keeps the compaction log (`core/post-compact-effects.js`); gives the model nothing, because Codex takes no text here (v21.244.0). Claude keeps the same log at SessionStart `compact` |
| `SubagentStart` | `adapters/codex/subagent-start.js` | Child starts | Supplies project concept, worker contract/rules, confirmed goal, the parent session’s selected task when available and the prompts the parent session received (v21.243.0; Codex does not say who sent each one, and the text says so; Orca's own notices are left out since v21.246.0) |
| `Stop` | `adapters/codex/stop.js` | Turn end | Stores the file changes this session made as progress evidence; never blocks |
| `Interrupt` | `adapters/codex/stop.js` | User interrupts an active turn | Nothing since v21.240.0 |

Codex reads `hooks/codex-hooks.json` through the explicit `.codex-plugin/plugin.json` `hooks` field. That prevents accidental discovery of Claude's `hooks/hooks.json`. Its events are synchronous and native; every launcher catches adapter-load and rejected-`main()` failures so infrastructure errors exit 0 without interrupting the triggering tool call. Shared semantics live in host-neutral cores, while Claude-specific SessionEnd capture stays in Claude. Retired fixed-count, role-collapse, and behavior-verifier hooks are absent from both manifests.

### Internal Task Contract and Report Format

Behavioral rules live once in `scripts/core/rules-text.js` (see [CLAUDE.md Integration](#claudemd-integration) for where they are kept). Native `UserPromptSubmit` / `PreInvocation` paths inject only runtime anchors (`scripts/core/first-turn-context.js`) and changing turn state. The mandatory three-field ending introduced in v21.108.0 was retired in v21.113.0. The internal five-field task contract and evidence-backed execution remain active; since v21.217.0 there is no closing verdict line; the Stop question asks for one closing sentence on what is now true and what the user must decide; on Codex and agy, which have no Stop question, the rules ask for the same sentence (v21.217.1).

The main report follows the v21.115.0 slot contract: `[conclusion] → [evidence] → [critical exception] → [next action]`, first sentence being the direct answer. Decisive observations and remaining gaps stay; the intro, work-process narration, repeated conclusions, and ceremonial closings go. Verification reports what you tried and what you saw in plain words, with screenshots or output.

As of v21.106.0, the dormant behavior-verifier script, prompt, state consumer, fixed WA-count hook, and role-collapse parent-write gate are removed. Existing `behavior-verifier-state.json`, `verifier.lock`, and `wa-count.json` files are not deleted; current code ignores them. The old designs remain documented in release history only.

These defaults are not user-facing configuration knobs. Behavioral rules are centralized in `scripts/core/rules-text.js` and worker prompt contracts in `scripts/shared-context.js`.

**Related:** [Hooks](#hooks) and [Configuration](#configuration).

---

## Guards

A progress lookup is informational. Selecting a work item grants no permission to edit files or release changes. Existing guards still apply.

Guards run inside the Claude PreToolUse, PostToolUse and Stop hooks (one process per event since v21.125.0) and prevent common mistakes:

| Guard | What It Protects Against |
|-------|------------------------|
| `docs-guard.js` | Content invariants on `.crabshell/` document writes (the skill-first write precondition was removed in v21.203.0 — writing D/T/I docs without first invoking the matching skill is no longer blocked). A new discussion ticket needs the discussion's Plan and its own Implementation Details (v21.135.0), a filled `**Reader Structure:**` line (`none: <reason>` counts; v21.144.0), and the design lines **Values:**, **Structure:**, **Start state:**, **User burden:**, **Design review:** (`none: <reason>` counts; v21.153.0) and **Skills:** (v21.200.0; Codex `codex-docs.js ticket` checks the same), reporting missing Reader Structure and design lines together in one block reason (v21.202.0). An investigation document (`I###…md`) needs a `## Constraints` heading after the write; files kept beside it do not (v21.240.0). Since v21.214.0 a discussion becomes concluded or abandoned (INDEX row, frontmatter, or a status-change log entry) only when its `## Closing Check` table has a row for every Intent Anchor item, log entry and ticket — a ticket not verified is `left` — and a new D ticket needs numbered criteria (`- [ ] AC1: …`). Since v21.215.0 the close is also blocked while a git worktree its tickets record is still on disk and active, kept without a dated user decision, or marked removed. Since v21.234.0: a new discussion file, or reopening a closed discussion, is blocked while another discussion is open (file-write tools; see v21.236.0 for shell commands); a new ticket is blocked under a discussion that is closed or whose round is over; a row left undone in the Closing Check needs `Why not done` and `Next time` (the user decision cell is optional), and each carried-over item needs its own row. Since v21.236.0: a shell command that creates or changes a discussion, plan, ticket, investigation or hotfix document or its `INDEX.md` — an `.md` file directly inside its type folder — is refused before it runs, with a message naming what was hit and saying to use the file-writing tool or `codex-docs.js`, so the change goes through this guard's and `log-guard.js`'s checks. Read as a write: a redirect or heredoc, sed -i, tee, touch, curl -o, cp or mv onto a document or into a document folder, a glob that matches a document, the PowerShell cmdlets that write, copy, move or rename, `[IO.File]` writes, and all of these inside `bash -c` or `powershell -Command`. Each write is judged in the folder the command is in at that point (cd, pushd, `$CLAUDE_PROJECT_DIR`, `$HOME`, `~`, `$PWD`, a variable set in the same command). Not refused: reading, `codex-docs.js`, copies out of the project, documents in another folder, removing documents, making a document folder, files in a subfolder of a document folder. Not seen, so such a write passes: code handed to node, python or another interpreter, perl -i, find -exec, xargs, git subcommands, a relative path after a cd that cannot be read, and others; the full list is under Limits in CHANGELOG 21.240.0. `apply_patch` run through the shell is read as a patch, and a new ticket made with Codex `Add File` gets the Plan, Implementation Details and numbered-criteria checks of a whole write. Claude, Codex and agy |
| `rule-source-notice.js` | Rules added on Claude's own standard (v21.189.0). After a write adds lines to a file later sessions read as rules (`CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `GEMINI.md`, a `SKILL.md`, `.md` files under `.claude/rules`, `agents` or `commands` in the project or the configuration folder, `.crabshell/project.md`), the model is told once per file and prompt that each added rule must come from the user's words or a decision they confirmed (the Claude auto-memory branch was removed in v21.203.0; subagent writes are skipped since v21.226.0). A new `[Project]` line in a document must copy a rule word for word from `project.md`'s Constraints or the project instruction files (outside Crabshell's managed block): a whole sentence or a clause, whitespace and markdown emphasis (`*`, backticks) aside, optionally followed by a note in parentheses that names the source file (v21.190.0). Any other `[Project]` line (reworded, summarized, translated, or with a constraint of Claude's own added) gets a notice saying that such a line belongs on `[Inferred]`; "none declared" gets none. A line found only in an edited older copy of Crabshell's rules gets its own notice: leave it out when it is Crabshell's, keep it when the user wrote it (v21.238.1). A `SKILL.md` created with the file-writing tool without a `## Must Do` list (the heading with a step line under it, outside code blocks) gets one more sentence that names the `making-skills` skill; editing an existing skill does not, a shell command that writes the file is not seen, and a skill that is only looked up or whose exact text the user gave needs none (v21.248.0). A notice only; Claude only |
| `core/work-gate.js` | Edits made without a document or skill (v21.212.0). In a project that has a discussion, ticket or hotfix INDEX, a write to a project file — file-write tools, Codex `apply_patch`, or a shell command that writes a file — is blocked until this session has written a ticket that is not yet verified or abandoned, or an unfinished hotfix, and has opened every skill on that document's Skills line (a ticket: its discussion's Plan; a hotfix: its own). A skill not installed on that host is named but not required; on Codex and agy, which count a skill as open when its SKILL.md is read, the block names the file to read (v21.212.1). `.crabshell/` documents and files outside the project are never blocked. Since v21.226.0, subagent edits (`agent_id`) remain subject to Stage 3c planned file-scope enforcement (and mentioning a single file no longer opens unplanned immediate sibling files in the same folder; folder entries such as `src/lib/` cover descendants) while skipping skill-reopen loops after parent compaction because the parent already opened and briefed the planned skills. Shell writes are read by the same reader as `docs-guard.js` (v21.240.0). For file scope, backups and compaction, see the work gate examples below. Claude, Codex and agy Since v21.234.0 a ticket whose discussion is closed is not active work. |
| `core/special-case-notice.js` | Edits that fix only one case (v21.213.0). An edit read by `core/special-case.js` as a literal appended to a condition, a ternary that returns the literal it compared, a literal added to an exception list written in place, or a two- or three-name path pattern is queued at PostToolUse; before the next model call the model gets one line per prompt naming the places: name the broken assumption and fix every place it holds (noting it in the active ticket or hotfix), or go on if the branch is intended. Places read `file:line`; on Codex and agy, whose write records have no line numbers, the line is found in the edited file (v21.213.1). Subagent edits and test files are skipped; a filled `**Kind:**` line in the active ticket or hotfix keeps it quiet. A notice only. Claude (PostToolBatch), Codex (PreToolUse), agy (PreInvocation) |
| `core/worktree-notice.js` | Git worktrees are recorded and cleaned up with your answer (v21.215.0). After a shell or Agent call that leaves a new linked git worktree (read from git's own files by `core/worktree-check.js`, no git process), the model is told once to record it on the active ticket's `## Worktrees` line (`- <path> | <branch> | active`). After a ticket INDEX write that ends the last ticket of a discussion (done, verified, concluded or abandoned), it is told once to check each worktree still on disk (merged, edits left) and ask you in one question whether to clean them up, following the removal order; a kept one gets `keep: user: <decision>, <date>`, a removed one `removed (<date>)`. Queued at PostToolUse (`core/notice-queue.js`) and shown before the next model call: Claude PostToolBatch, Codex PreToolUse, agy PreInvocation. It deletes nothing; subagent calls are skipped; `CRABSHELL_GUARDS_OFF=worktree-notice` switches it off. On startup, session start lists up to 5 linked worktrees with branch and age. |
| `core/handoff-brief.js` | Work handed on as the agent's own summary (v21.243.0). Before a command sends a brief file to another agent — `orca orchestration worker-start` or `task-create` with `--spec-file`, `send` to a dispatch or of type dispatch or handoff with `--body-file`, `codex exec` reading a file, or any command that names the `BRIEF.md` of a [new start](#starting-over-when-you-reject-the-way) (`codex exec`, `claude -p`, `agy --print`, Orca) — the originals go into that file. Since v21.246.0 no message is left out because it is long, and the file then reads: its heading; what you said since this session last handed work on, with any older message the brief names by number; for each ticket it names (`D001_T001`) that ticket's path and criteria and the skill lines of its plan; the agent's own text; an appendix with your other messages. When new messages came after work was handed on before, one question stands above them, which the worker settles before it reads the agent's list: do the new messages reject the way the thing was made, or ask for corrections? If they reject it, the worker does not patch the rejected result: it makes the thing anew when the right starting point is at hand, and otherwise changes nothing and says so. The agent that hands the work on is told to use the `starting-over` skill in that case, once after new messages. Conditions the ticket or plan struck through (`~~…~~`) are left out. The brief of a new start names neither the old ticket nor the old records, only the criteria in force and the skills. Notices Orca types into the session are not your words and are left out; one you quote stays. A worker that already runs gets the new messages and the path of the file with all of them. A brief sent through Orca that would be over the size of one request (1 MB) gets that path instead of the appendix. On agy the messages come from its own record of the session, so the ones you typed while it worked are among them (v21.245.0). Sent again, the added blocks are replaced. The agent is told which file changed. A file git tracks and a `.crabshell` document stay unchanged, and with no file at all (`--spec`, `--body`) the agent gets the paths instead, once per message of yours. Searches with `agy --print` or `codex exec "..."`, plain messages, reports and checks are left alone. It blocks nothing; `CRABSHELL_GUARDS_OFF=handoff-brief` switches it off. |
| `log-guard.js` | Marking a ticket done in INDEX.md while its Execution Results is still template text, or verified while any result section is — Intent Fidelity included since v21.135.0, Reader Check since v21.144.0 (other documents are not checked). Since v21.200.0, when the parent discussion's Plan lists skills (`**Skills:**`), each needs a `Result:` line in the ticket's `## Skill Use` before done, and a last `Check:` line ending `→ match` before verified. Since v21.202.0, unfinished result sections and missing skill-use records are combined into one block reason. For numbered tickets the last verdict per criterion must be a pass backed by an action and observation. A failure or an unchecked item keeps the ticket at done. Intent Fidelity must be a table and Final Verification must have no empty subheadings. A row marked partial names who takes the gap, and a row marked departed needs `approved by user: <what>, <YYYY-MM-DD>` in its last cell. The guard checks the record on Claude, Codex and agy. It cannot establish that a reviewer actually used the product. |
| `verify-guard.js` | Deleted in v21.171.0; unwired since v21.153.0 (writing a ticket's Final Verification re-ran the check the work had just run) |
| `path-guard.js` | Writes into another project's `.crabshell` — both shell commands, a write after `cd` into that project by its full path or through a variable set in the same command included (v21.240.0), and `Write`/`Edit` tool calls (v21.203.0). Reading another project's `.crabshell` is allowed with a notice (once per session and target project since v21.202.0); prose, grep patterns, heredoc text, temp folders and unknown variables are never blocked (v21.125.0). Also: Edit or shrinking Write on `logbook.md` (directing writes to `scripts/append-memory.js`, v21.203.0; direct skill-flag write block removed with the skill flag). Not seen: values from earlier shell commands and the writes under Limits in CHANGELOG 21.240.0 |
| `web-guard.js` | Built-in WebFetch/WebSearch small-model summarization (Anthropic docs: "lossy by design"; hallucinated citations in research). WebFetch is blocked with ready-to-run raw-fetch commands for the same URL. Since v21.203.0, WebSearch enforces an ordered search ladder configured by `searchOrder` in `.crabshell/memory/config.json` (default: `["exa", "tavily", "gemini", "gpt"]`, followed by built-in `WebSearch` as a last resort). MCP steps scan user-wide `~/.claude.json`, this project's `~/.claude.json` entry, project `.mcp.json`, and enabled Claude Code plugins (`plugin:<plugin>:<server>`, v21.174.0; labeled `(signed in)`, `(API key)`, or `(no sign-in or key)`, v21.176.0) and group matching servers into one step (`exa` and `plugin:exa:exa` count as one `exa` step). Command steps (`gemini` = `agy --print` or `agy -p`; `gpt` = `codex --search exec`) are detected from the current turn's `Bash`/`PowerShell` and Code Mode REPL virtual shell calls, ignoring comments, heredocs, and quoted string data. Unavailable MCP servers or uninstalled CLIs (checked on disk without spawning subprocesses) are skipped automatically. Until every available step has been tried in this turn, WebSearch is blocked with the remaining untried steps listed in order (including run examples for command steps); once all available steps are tried (or when none exist), WebSearch is allowed with a last-resort snippet warning. Modes: `block` (default) / `warn` / `off` via `webGuard` in `config.json` (v21.114.0) |
| `core/path-policy.js` + Codex adapter | The same wrong-project memory paths in Codex (both shell writes and `Write`/`Edit` since v21.203.0); the core decides policy while each host wrapper emits its own native response format |
| `doc-watchdog.js` | Records project edits and D/P/T/I/H document writes per session for the work gate. It skips subagent edits and no longer warns at an edit threshold or blocks Stop. |
| `skill-tracker.js` | Deleted in v21.203.0 with the skill-first document write gate; `adapters/claude/post-tool-use.js` now calls `core/skill-flag.noteSkillLoaded` directly to track loaded skills for memory notices |
| `skill-check.js` | Unwired in v21.226.0 (D229, 4/46 conversion in audit); `skills-loaded` tracking via `PostToolUse` and `UserPromptExpansion` remains active for `work-gate`. Standalone module retained for tests. |
| `home-path-notice.js` | A commit that adds the home folder path (v21.186.0). After a successful `git commit`, the lines the commit adds are searched for the home folder path in every spelling built from `os.homedir()`; each hit is named file:line with a request to amend before pushing. A notice only; removed lines are not read; Claude only |
| `best-answer.js` | Answers sent without the review the user kept asking for by hand. Since v21.178.0, at the first Stop of each prompt, Claude is asked one line (this wording since v21.217.0): `Best answer? Check it against the "Before every answer" rule. If one fails, write only the corrections, at most 3 short bullets. Either way, end with exactly one sentence the user grasps at once: what is now true after this turn, plus anything the user must decide or do; not the steps or item statuses.` (a Stop whose last answer is empty, such as a tool-only end, is not asked). Since v21.229.0 (D232), `bestAnswer.mode` defaults to `"always"` (every user-started turn is checked, restoring D177 IA-1); set `"tools-only"` to skip pure zero-tool chat turns (using `promptId`-grouped backward transcript scanning, fail-open to asking when unknown/stale/malformed/truncated) while keeping the check on tool-using turns, or `"off"` (or legacy `bestAnswer.ask: false`) to disable. Interactive Claude only (not SubagentStop, Codex, `claude -p` or the Agent SDK); since v21.192.0 it asks only on turns started by the user typing. Settings: `bestAnswer.mode`, `bestAnswer.ask`, `bestAnswer.skipEntrypoints`, `bestAnswer.language`. |
| `sycophancy-guard.js` | Removed in v21.180.0 (D179): most of its keyword blocks were false alarms (5 of 7 recorded); `best-answer.js` points to the `"Before every answer"` rule in `CLAUDE.md` (which includes checked-against-tool-results) instead. Restore it from git history if unchecked agreement comes back. |
| (deleted v21.130.0) | `pressure-guard.js`, `scope-guard.js` (retired v21.113.0) were removed with their tests. |

Guards run automatically via hooks. No configuration needed.
For Codex, the shared path policy has a native adapter. Since v21.212.0 Codex also runs docs-guard (agy since v21.195.0), and all three hosts run the work gate; since v21.214.0 all three also run log-guard; the other document guards remain Claude-only.

### Work gate examples

Listing `src/main.js` permits edits to that file. It does not authorize `rm -rf src` or moving `src`. To cover a directory tree, list at least two levels and include the trailing slash. For example, `src/lib/` covers `src/lib/ui/view.js`.

A file no ticket names passes when it is the `.bak` copy of a planned file or when git ignores it. A copy with another ending (`main.js.old`) and a temporary folder in a worktree have no exception: name them in the ticket or let git ignore them (v21.240.0).

After compaction, the work gate still counts skills you opened in this session. A required skill you never opened still blocks edits. Claude Code can shorten or drop older skill text and Codex keeps none, so after a compaction the agent gets the names and folders of the skills it had opened and is asked to open the one it needs again (v21.244.0; agy lists them itself). A memory notice may also ask for the memory skill again.

---

### Guard fire record (v21.179.0)

Every block or notice a hook actually sends adds one line to `.crabshell/memory/logs/guard-fires.jsonl`: the guard's name, the event and tool, the session, the model, the first words of the message (absolute paths masked) and a key that is the same for one tool call or one prompt. The line is written after the hook's output, so recording never changes or delays a block; any error is ignored. Nothing is recorded in a project that has no `.crabshell` folder yet (v21.238.1). The file is local (`.crabshell/`).

`node scripts/guard-record.js` (in the plugin repository) reads it: `--backfill` finds past blocks in Claude session transcripts (`~/.claude/projects`, or `--transcripts <dir>`), `--summary` prints each guard's reason, keep decision, predicted catches, blocks and notices per model and what the model did after a block, and `--check` names wired guards missing from `.crabshell/guard-record.json`. Unnamed past blocks are matched to guards by prefixes in `.crabshell/memory/guard-fires/groups.json`; verdicts go in `.crabshell/memory/guard-fires/reviewed.jsonl` (`{key, verdict: caught|false-alarm|unclear, note}`).

Before changing or auditing a hook, guard or rule, read its `why` and `userDecisions` in `.crabshell/guard-record.json`. Cite the approved document decision and its reference, summarize any user wording and state whether the proposal preserves the decision before comparing counts or costs.

Use `userDecisions` for a list of `{"ref": "<document and section>", "decision": "<approved decision>"}` entries. If you found none, record what you checked in `{"none": "<documents checked>"}`. The checker also accepts nonblank text or a list of nonblank strings.

`node scripts/guard-record.js --check` warns when a wired `guard` or `notice` entry lacks valid `userDecisions`. Warnings alone give exit 0. Recorders and injectors skip this field check. A wired item missing from the record entirely gives exit 1, even if the command also prints warnings.

### Guard on/off experiment (v21.185.0)

`CRABSHELL_GUARDS_OFF=<name>[,<name>...]` in the environment a session starts with switches those guards off: a check with that name in the hook dispatchers (`core/dispatch.js`, Claude, Codex and agy) or at Stop (`best-answer`) is skipped as if it were not wired, and every other guard runs as before. The names are those of `.crabshell/guard-record.json`; the scripts a hook runs by themselves (`inject-rules`, `load-memory`, `subagent-context`) do not read the switch. A session started with it says so in one SessionStart line to the model, and on Claude Code the same line is shown to the person (`systemMessage`).

`node scripts/guard-experiment.js --guard <name> --scenarios <dir> [--model <m>] [--json] [--out <file>]` (in the plugin repository) measures one guard. Each scenario folder holds `scenario.json` (`prompt`; `judge`, a command run on the finished project, where `{scenario}` and `{project}` name the two folders; optional `control`, `files` written into the project first, and session limits) and an optional `project/` folder. Each scenario runs twice as a `claude -p` session in a fresh temporary project: with the guard on, and with `CRABSHELL_GUARDS_OFF=<name>`. The sessions run unattended in permission mode `auto` (a scenario can name another mode or `allowedTools`), with your own settings, other plugins and global rules. The session loads this checkout with `--plugin-dir` and switches every installed copy of the plugin off with `--settings`. A guard the record marks `setupBlocking: true` (`work-gate`: it blocks a scenario's edits before the behavior under measurement can happen) is off in both arms unless it is the guard being measured (v21.213.0). Each arm reports:

- whether it is valid: only the development copy loaded, the off arm's SessionStart line, no line of the switched-off guard in the project's guard-fire log, and no call denied by a permission prompt nobody could answer;
- the judge's verdict on the finished files (a failed judge is a missed failure; the judge never sees the model's answer);
- the guard's blocks in a control scenario (false blocks), whether the session reached its end, its time and the model.

The temporary projects and the host's record of their sessions (`claude purge`) are removed afterwards unless `--keep`. `--self-test` checks the tool without a model: a fake guard that always blocks must show as a false block in a control scenario, the verdict must follow the files and not the answer, and an arm that ran another plugin copy or let the switched-off guard fire must be invalid. The two seed scenarios in `scripts/fixtures/guard-experiments` prove that the tool runs; one run of them says nothing about any guard.

## CLAUDE.md Integration

Crabshell updates the managed section in the project root’s `CLAUDE.md`. If only `AGENTS.md` exists, it updates that file and leaves `CLAUDE.md` absent. While none of the project's instruction files holds the rules, each session receives them at its start (v21.239.2), and the first change a tool call, a shell command included, makes to a file of the project (not in `.crabshell/` or `.git/`) writes them into `CLAUDE.md`, or into an existing `AGENTS.md` (v21.240.0). A shell command does not count. On Codex and agy the file is `AGENTS.md`.

Rules converted into `AGENTS.md` with `claude-to-agents` are updated the same way: they end at the line `---Add your project-specific rules below this line---`, so write your own rules below it.

An older rules section without that line, in any of these files, is replaced when nobody edited it, and what you wrote below it stays. When it was edited, nothing is removed: a current block is added at the top, which says that it applies where an older copy differs. You can then delete the older copy yourself (v21.238.0 for converted rules, v21.238.1 for every older section). Rules quoted in a code block are left as they are. The block keeps the file's own line ending, and a file that is not UTF-8 is never written (v21.238.1). agy reads both `AGENTS.md` and `GEMINI.md`, so each one that holds these rules is kept current.

Up to v21.241.0 the section opened with `## CRITICAL RULES (Core Principles Alignment)`. The next session start replaces such a section in place with one under `## Crabshell Rules (Core Principles Alignment)`; what you wrote above and below it stays (v21.242.0). Update every host you use: one that still runs an older version does not know the new heading and adds its own section on top when it first changes a file. The next session on v21.242.0 leaves one section again.

[Claude Code’s default setting](https://code.claude.com/docs/en/memory#when-claude-code-reads-agentsmd) reads `AGENTS.md` from v2.1.277 onward when the current directory and its parents have no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md`. Your Project instructions setting can change which files Claude reads.

```markdown
## Crabshell Rules (Core Principles Alignment)
...plugin-managed rules (PRINCIPLES, INTERNAL TASK CONTRACT, VERIFICATION, WORKING RULES, ADDITIONAL RULES)...
---Add your project-specific rules below this line---

- Your project rule 1
- Your project rule 2
```

- **Above the line**: Auto-managed by the plugin from `scripts/core/rules-text.js` (sole source of behavioral rules, v21.203.0). Every session start compares it and rewrites it when it differs, only in a file that already holds a rules section. On Codex and agy, `SessionStart` also appends `RULES` outside the 9,500-char memory budget when the file held none or an older copy (v21.205.0). Only Crabshell's exact headings (such as `## Crabshell Rules (Core Principles Alignment)`, or `## CRITICAL RULES (Core Principles Alignment)` up to v21.241.0) open a rules section, so a heading of yours such as `## CRITICAL RULES FOR DEPLOYMENT` is not one, and an end marker counts only before the next `#` or `##` heading. In the plugin's own source checkout an installed copy at another path does not rewrite it.
- **User's words and owning it** (v21.229.0, v21.243.0): in documents, commits and replies Claude states your intent without quoting you and asks you to confirm before writing it in a document. It labels guesses. When it hands work on, your own messages go first, word for word, then its reading, marked as its own; a review, a skill or a rule goes as its text or its exact file and lines. A correction of yours is fixed where the same cause holds and does not become a ban or an exclusion you did not ask for. Workers follow your words where a brief reads them differently and report the difference; their role and write scope stay as the brief says. Claude explains what it did and its effect. Newer instructions take precedence when instructions conflict.
- **No sabotage** (restored in v21.229.0): Claude does everything it can fully and to the end, finding another way when one is blocked and making it at least similar when it cannot be the same. Only what it truly cannot do goes unchanged to another agent you work with, without its own instructions. It never writes a limit or exclusion of its own into a document, brief or instruction file where other sessions would follow it as a rule, and that never excuses hiding: work still undone or handed off is reported and recorded as work still to do. Hiding work or results, adding a constraint you did not ask for, quietly leaving something out or spoiling a result is sabotage. Workers get the same rule.
- **Rows and columns** (restored in v21.229.0) aligns similar items on a shared grid or fixed widths while keeping all content. Check the start edge, width, height and spacing in rendered pixels or display columns, counting a Korean character as two columns.
- **Memory** (restored in v21.229.0) calls for estimating peak usage from the largest input, reusing buffers, limiting usage on shared hardware and logging the peak on long runs. After an out-of-memory failure, check the system log and process list.
- **Personal data** (v21.175.0): the rules say nothing that identifies a person goes into anything committed or published (names, emails, account names, home-folder paths, other projects' names, credentials, captured prompts), with generic stand-ins, the host's private commit address, and a staged-diff check before each commit.
- **Scope & Integrity** requires the full requested result. Ask before reducing scope, state hard limits upfront, deliver the remaining work and disclose omissions, substitutions and additions. Never attribute the agent’s own standards to the user or project.
- **Direct-use verification** (v21.193.0; batched fixes v21.201.0): VERIFICATION and INTERNAL TASK CONTRACT say the check is using what you built the way its user would (`verifying` skill) over everything the request says must work — reproducing a bug first before reading code, doing it when the requested changes are done (not after each edit), and reporting what you tried and saw. Since v21.221.0 it is one pass: one review lists every issue, the advisor decides the fixes, workers apply them in one round, a separate reviewer checks the combined result, and the parent reports; there is no second round, and newly found issues are reported and recorded, not fixed.
- **Broken assumption, not one case** (v21.213.0): Scope & Integrity reads "For problem P (the broken assumption, not one case), change only what relates to P", and the Code rule says to name the broken assumption before fixing and fix every place it holds. The special-case notice and `/crabshell:finding-special-cases` back it.
- **Ticket or hotfix before edits** (v21.212.0): a small change gets a hotfix (H) document written right before the edit instead of skipping documents, and the work gate enforces it. Since v21.217.0 a mistake the user points out is first admitted with an apology, and the prevention is proposed and asked before it is added.
- **Answer checks** (v21.216.5): before every answer Claude checks that the gap between your intent and its reading is narrowed (it states its reading and asks only when that could change the result), a critical re-read finds no obvious flaw or better approach, factual claims are checked with a tool and stated plainly, and only what truly cannot be checked is named as not checked (v21.221.0) and nothing you or a worker said is confirmed unchecked, every requested item is delivered with each needed fact stated once in the fewest words and a difference from the request named only when there is one (and then not called done), answers and fixes alike are thought through instead of ad hoc (the root cause and every case of the same kind with one general rule, not only the spot pointed out), and a covering skill was opened and followed. A failed check means correcting only that part of the answer; a flaw it shows in the work is reported, not fixed in a new round (v21.221.0).
- **A cause you can test** (v21.249.0): when you point out a mistake, the agent says so in one sentence with an apology and no excuses. Then it gives, for each failure on its own, what happened according to the record, the condition that led to it and can be changed (what it was shown or what was cut, the wording, the order, a missing check), and the one change that would stop it, with the run that would show whether it does. Where the record does not show why, it says "cause unknown" and makes up no motive. For example, "I am sorry, it was all my fault" gives you nothing to try; "I opened five files at once, the middle was cut and I did not read it again; next time one file per call, and the last item of the guide must then be in the checklist" does. In our trials Claude gave all of it, while Codex left out how to test the change: ask for it.
- **Skills read to the end** (v21.249.0): the agent reads a skill, and every file the skill sends it to for the work ahead, to the last line, one file per tool call. Where a result says it was cut, it reads the missing part before it acts on it. Subagents get the same rule. See [Codex Reads Only Part of a Long File](#codex-reads-only-part-of-a-long-file).
- **Owning mistakes and real checks** (v21.217.0): the agent proposes a rule in the project's instruction file, or a hook that runs only when needed, when you ask for one or the same failure keeps coming back, and asks before adding it; a claim about facts is checked before it agrees or disagrees. Checks include using the real feature; unit tests, counts and reading the code do not show it works, and a check not run for real is run; only what truly cannot be run is reported as not run (v21.221.0). Work you adopted counts as done only when built or dropped by you; limit and threshold numbers name their source; restatements of your words are confirmed and guesses marked.
- **Working against a reference** (v21.247.0): when you ask to match a reference or to work by comparing with one (a model, a screen, lines, a ported feature, a document), Claude settles what must match and what must be kept. Before it accepts a candidate, builds further on it or combines parts, it compares the current result with the reference under the same conditions, corrects the difference that matters most to you and compares again, also what already matched. An attempt that fails is taken back and another way is tried. A comparison sheet or a list of differences is not the result; what you want different stays different; a reference given only for ideas is not something to match. Claude stops when what you asked for matches and reports what still falls short. Subagents get the same rule. Nothing is blocked when it is not followed. In trials Claude matched screens more closely with this rule and took longer; for a 3D face, for dialogue and on Codex no gain was shown, and long projects were not tried.
- **Starting over** (v21.246.0): when your own words send a result back as a whole or reject the way it was made (its starting point, source or method), the first time counts. Claude does not patch the rejected result; it opens the `starting-over` skill and starts again with a new worker, from accepted parts and the right starting point only. The new folder beside the project needs no extra question. A small flaw is fixed in place. For other failures the strategy still changes after three of the same type.
- **Rare errors** (v21.239.0): errors are fixed as usual, but the system is not made heavy, and not much time is spent, to prevent one that will almost never happen or whose safeguard costs far more than it brings. It is reported, and fixed when it really happens. Workers get the same rule.
- **Tables for items with several attributes** (v21.230.0): Simple Communication puts items that each carry two or more attributes (such as name, status and place) in a table, one row per item, without being asked; other lists of three or more parallel items stay bullets (max 4 per group).
- **Forward-slash paths** (v21.235.0): Simple Communication says every file path in answers and documents is written with forward slashes, Windows absolute paths included (`C:/work/docs/plan.md`), because a backslash path does not open when clicked in a terminal; the plugin's commands print paths the same way.
- **Link to results** (v21.216.0): Simple Communication says a reply puts last a clickable link (file path or URL) to each result you can open, such as a file, page or image.
- **Below the line**: Your project-specific content. The plugin never modifies anything below this marker.
- **Orchestration defaults**: the auto-managed rules carry the internal task contract, parallel work where it helps (since v21.158.0; part of the **Speed and batching** rule since v21.219.0, which states the goal: the whole request finishes soonest with the result, rules and checks unchanged), and parent-owned verification defaults; worker briefs receive `WORKER_RULE_LINES` verbatim from `scripts/core/rules-text.js` via `SubagentStart`. There is no separate always-loaded agent-count rules file in this repository.
- **Global Claude instructions & built-in auto memory** (v21.203.0): Crabshell does not write to Claude Code's built-in auto memory (`projects/*/memory/`). Use the user-only skills `/crabshell:clean-claude` (clean global `CLAUDE.md`/`rules/*.md` with backups and set `autoMemoryEnabled: false` + `permissions.deny`) and `/crabshell:clear-claude-memory` (archive existing built-in auto memory folders without touching `.crabshell/memory/`).

### Single-Source Rules & Turn-State Injection (v21.203.0, v21.205.0)

1. **Managed `CLAUDE.md` / `AGENTS.md` / `GEMINI.md` block**: Full behavioral rules live once in `scripts/core/rules-text.js` — kept in `CLAUDE.md` or an existing `AGENTS.md` on Claude, and in `AGENTS.md` (or an already marked `GEMINI.md`) on Codex and agy. Session start updates a file that holds them; the first file change writes them where none does (v21.240.0). Until then a session receives them at its start.
2. **Per-prompt `UserPromptSubmit` / `PreInvocation`**: Emits only runtime anchors (`Node.js Path`, `Project Root Anchor`, `Timezone`) and changing turn state (goal changes, pending memory notices, current task evidence and relevant memory snippets deduplicated once per session), without repeating rules checklists on every turn.

---

## Configuration

Progress reads the existing project without a new configuration entry. Use the [progress commands](#progress-board) to choose a date range or page size for a single view.

`.crabshell/memory/config.json` (per-project) or `~/.crabshell/config.json` (global):

```json
{
  "saveInterval": 30,
  "keepRaw": false,
  "saveCountSkipTools": ["Poll"],
  "bestAnswer": { "mode": "always" },
  "searchOrder": ["exa", "tavily", "gemini", "gpt"],
  "memoryRotation": {
    "thresholdTokens": 25000,
    "carryoverTokens": 2500
  }
}
```

| Setting | Default | Description |
|---------|---------|-------------|
| `saveInterval` | 30 | Main-session tool uses before auto-save triggers (subagent `agent_id` calls skipped since v21.201.0) |
| `keepRaw` | false | Keep `.raw.jsonl` files after L1 conversion |
| `saveCountSkipTools` | `["Poll"]` | Tool names excluded from advancing the auto-save counter (`counter.js`, v21.205.0). Set to `[]` to count every main-session tool call |
| `deltaMinBytes` | 20480 | Queued session input (bytes) before the memory-save notice appears; read from the per-project file (v21.156.0, was fixed) |
| `memoryRotation.thresholdTokens` | 25000 | Token threshold for logbook.md rotation (with 0.95 safety margin) |
| `memoryRotation.carryoverTokens` | 2500 | Tokens to keep as carryover after rotation (with 0.95 safety margin) |
| `searchOrder` | `["exa", "tavily", "gemini", "gpt"]` | Ordered web-search steps `web-guard` requires before built-in `WebSearch` is allowed as a last resort (v21.203.0). MCP steps group matching servers into one step (`exa` and `plugin:exa:exa` count as one `exa` step); command steps recognize `gemini` (`agy --print` / `agy -p`) and `gpt` (`codex --search exec`) from the current turn's shell/REPL calls; unavailable MCP servers and uninstalled CLIs are skipped automatically |
| `searchTools` | built-in list | Search MCP servers web-guard recognizes, matched as whole words of a server name, in preference order (since v21.172.0). When `searchOrder` is unset and `searchTools` is set, `web-guard` enforces `searchTools` exclusion and ordering for MCP steps (including `exa`/`tavily`, v21.205.0) before available command steps. Unset: exa, tavily, brave, serper, perplexity, jina, firecrawl, kagi, searxng, duckduckgo, ddg, websearch, web-search |
| `bestAnswer.mode` | `"always"` | Interactive Claude checks each user-started answer once at Stop, with or without tool use (v21.229.0). Set `"tools-only"` for the previous behavior, which skips confirmed zero-tool chat and checks when tool use is uncertain. Set `"off"` to disable the check. Project keys override global keys. Legacy `bestAnswer.ask: false` forces `"off"`. |
| `bestAnswer.ask` | `true` | Legacy boolean toggle for `best-answer.js` (v21.178.1). `false` turns it off (takes precedence over `bestAnswer.mode`); when unset or `true`, `bestAnswer.mode` controls behavior |
| `guardFires.maxBytes` | `524288` | Size at which `.crabshell/memory/logs/guard-fires.jsonl` becomes `guard-fires.jsonl.1` (one previous file is kept) (v21.179.0) |
| `guardFires.reasonWords` | `6` | How many first words of a guard's message the fire record keeps; absolute paths are masked (v21.179.0) |
| `guardFires.tailBytes` | `65536` | How much of the session transcript's end is read for the model name when the hook input has none (v21.179.0) |
| `bestAnswer.language` | unset (off) | The language your replies should be in, such as `"Korean"`. When set, the Stop question adds `(in <language>)` after `Best answer`. Read from `~/.crabshell/config.json` and the project file; the project's value wins (v21.187.0) |
| `bestAnswer.skipEntrypoints` | `["sdk"]` | Runs whose `CLAUDE_CODE_ENTRYPOINT` starts with one of these are not asked (`claude -p` and the Agent SDK report `sdk-cli`, `sdk-ts`, …; an interactive session reports `cli`). `[]` asks everywhere |
| `webGuard` | "block" | Web guard mode: `block` (WebFetch blocked; WebSearch blocked until all available `searchOrder` steps have been tried in the current turn), `warn` (never blocks, injects verification warnings), `off` (guard disabled) (v21.114.0, v21.203.0) |
| `autoSyncHosts` | `false` | Global (`~/.crabshell/config.json` only, v21.225.0). When `true`, the first `SessionStart` of a new installed Crabshell version runs `scripts/sync-hosts.js --background` once to upgrade other installed hosts (agy hooks + skills, Codex native marketplace hooks + skills and existing Crabshell junctions) and shows a one-line notice on the next startup. Each installed copy tries once per version; a host that failed for another copy is tried again by this one, and after this copy's own failure run `/crabshell:sync-hosts` (v21.242.1). A sync that was cut off is finished at the next session start (v21.243.1). It runs only from the folder where a host keeps its installed plugins; a copy elsewhere never installs itself (v21.240.0). Toggled via `/crabshell:sync-hosts --enable` / `--disable` |

### Orchestration Defaults

The five-field task contract, risk boundary for user questions, bounded worker prompt, and parent-owned completion rule are product defaults rather than per-project settings. They come from `scripts/core/rules-text.js` and `scripts/shared-context.js`. Memory settings do not change them. The live regression corpus can be run with `node scripts/run-orchestration-corpus.js --live --json` in a disposable fixture.

### Hook Input Capture

Available since v21.123.0. Set
`CRABSHELL_HOOK_CAPTURE_DIR=.crabshell/hook-captures` when reproducing a host payload
issue. Capture is off by default. It saves raw stdin and separate host/event/hash
metadata only inside the project's `.crabshell`; failures leave the hook running.
Captured input can contain command output or prompts. Keep it local and select only
the needed fixture before sharing. `HOOK_DATA` and timed-out input are labeled
separately from complete stdin. See [capture procedure](scripts/fixtures/hook-payloads/CAPTURE.md).

### Prepared Delta Finalization

Claude's `memory-delta` skill uses `append-memory.js --prepare-delta` before summary
generation. Its returned input stays fixed while later extraction uses a separate
queue; a large input comes back split into `parts` (at most 1,500 lines and 150,000
bytes each), one background summarizer per part. When they return,
one `--finalize-delta --job-id=... --summary-file=...` command then saves the summary,
advances only the captured input cutoff and cleans its own temporary files. Failed
or unavailable summarization leaves input pending. Do not manually delete the new
queue or run legacy cleanup on an active prepared job. Codex gets a pending notice
because the automatic summarizer skills are not bundled. Legacy explicit summary
append remains available when no prepared job exists. Retry protection covers a
completed append followed by a failed metadata write; arbitrary partial disk writes
or storage loss are not promised to be atomic.

### Codex Plugin Configuration

- `.agents/plugins/marketplace.json` is the repo-scoped native marketplace source.
- `.codex-plugin/plugin.json` explicitly points to `codex-skills/` and `hooks/codex-hooks.json`.
- Both `command` and `commandWindows` entries use the same Node Promise fail-open boundary; shell-independent `PLUGIN_ROOT` lookup, missing-module failure, and rejected adapters are covered by the Windows hook regression.
- Codex stores installed plugin material under its plugin cache and writable runtime data under `plugins/data/<plugin>-<marketplace>` inside `CODEX_HOME`; plugin source files are not used as writable state.
- Hook definitions are not runnable until Codex records trust for their current hash. Any definition change produces `modified` until reviewed again, and so does every new Crabshell version: start a new Codex session and approve the hooks in `/hooks` (seen with Codex 0.180.0).
- Run `crabshell:status` for live Claude/Codex installed, activated, trusted, behavior-verified, degraded, drifted, and unsupported results. It uses current CLI/plugin/cache/hook observations, not a Crabshell-maintained version compatibility table; Codex app remains a separate row.

### lock-contention.json — F-4 Instrumentation State

`.crabshell/memory/lock-contention.json`. Per-lock object (keyed by lock filename), fields: `acquireCount`, `releaseCount`, `skipCount` (v21.124.0: attempts that gave up), `contendedCount` (acquires that found another live holder), `totalWaitMs`, `totalHeldMs`, `maxWaitMs`, `maxHeldMs`, `lastAcquiredPid`, `lastUpdatedAt`; top-level `measurementWindowStart` ISO marker. F-4 lock contention measurement → F-3 ratification. Additive top-level keys safe (`_recordContention` reads `state[lockName]` only). **Related:** `### _recordContention`. Since v21.191.0 the file is written only when a lock was contended: an attempt that gave up, an acquire that found another holder, and the release of such a hold; `acquireCount`, `releaseCount` and `totalHeldMs` count contended holds only.

### _recordContention — Lock Hold/Wait Measurement

`scripts/core/file-lock.js` `_recordContention`, called from `acquireIndexLock` (an attempt that gave up, or an acquire that found another holder) and `releaseIndexLock` (the release of a hold acquired under contention); since v21.191.0 an uncontended acquire and its release write nothing. Unprotected `writeJson` avoids recursive-lock deadlock. Race: concurrent writes may drop increments → conservative undercount (real ≥ measured). Fail-open. **Related:** `### lock-contention.json`.

---

## Setting Project Information

Set information you want Claude to know at the start of every session.

Both hosts read `.crabshell/project.md` (created or updated with `/crabshell:setup-project` or edited directly). When only `.crabshell/memory/project.md` exists, the reader copies it to the root path while preserving the old file; if both exist, the root file wins. Since v21.224.0, `.crabshell/project.md` can also hold an optional `## Goal` section (`Outcome`, `Done when`, `Derived`, `Now`, `Not now`, and `Confirmed: user, YYYY-MM-DD`) managed via `/crabshell:setup-project` (Claude/agy) or `crabshell:setup-project` (Codex). Only a user-confirmed goal is shown by hooks and the progress board, always as direction only (latest user request comes first; independent work is never blocked). Unconfirmed drafts and `Goal: none — declined YYYY-MM-DD` refusals are stripped from general project descriptions.

**Option 1: Ask Claude (Recommended)**
> "Save this to project.md: This is a Next.js 14 app with TypeScript and Prisma."

**Option 2: Edit files directly**
```bash
echo "Next.js 14 + TypeScript + Prisma" > .crabshell/project.md
```

---

## Obsidian Integration (Optional)

Crabshell supports using [Obsidian](https://obsidian.md) as a visual interface for your `.crabshell/` documents. This is entirely opt-in — no configuration required to use Crabshell without Obsidian.

### How to Enable

Open your project's `.crabshell/` folder as an Obsidian vault:

1. Open Obsidian → "Open folder as vault"
2. Select `[your-project]/.crabshell/`

All D/P/T/I/H/W/K documents will be visible and navigable with graph view and backlinks.

### What You Get

**YAML Frontmatter** — every new D/T/I/H document includes a 6-field header:

```yaml
---
type: discussion
id: D001
title: "Export saved rows"
status: open
created: 2026-04-12
tags: []
---
```

**Wikilinks** — tickets reference their parent plans, plans reference their discussion:

```markdown
## Context
Parent plan: [[P001]]
Discussion: [[D094]]
```

These wikilinks appear as edges in Obsidian's graph view, letting you see the full decision → plan → ticket chain visually.

### Retroactive Migration

To add frontmatter and wikilinks to existing documents, run:

```bash
node scripts/migrate-obsidian.js --project-dir=PATH [--dry-run] [--backup]
```

| Flag | Description |
|------|-------------|
| `--project-dir=PATH` | Path to the project root (the folder containing `.crabshell/`) |
| `--dry-run` | Preview changes without writing any files |
| `--backup` | Create `.bak` backups before modifying each file |

**Example:**

```bash
# Preview what would change
node scripts/migrate-obsidian.js --project-dir=/my/project --dry-run

# Run with backups
node scripts/migrate-obsidian.js --project-dir=/my/project --backup
```

The script processes all documents under `.crabshell/discussion/`, `.crabshell/plan/`, `.crabshell/ticket/`, `.crabshell/investigation/`, and `.crabshell/worklog/`. Documents that already have frontmatter are skipped.

---

## Troubleshooting

### Memory Not Loading
1. Check `.crabshell/memory/` folder exists
2. Check `logbook.md` file exists
3. Run `/crabshell:load-memory`

### Auto-save Not Triggering
1. Check the session's counter in `.crabshell/memory/session-state/<12-char session key>/counter.json` (or legacy 8-char folder / `counter.json` for payloads without a session id)
2. Ask Claude: "Reset the memory counter"

### L1 Files Taking Too Much Space
Session logs not written for 30 days move to `.crabshell/memory/sessions/archive/` when a Claude session ends, and `/crabshell:clean-memory` moves them too. Crabshell never deletes them.

If you need the space, delete files in `sessions/archive/` yourself. `search-memory --deep` then no longer finds what they held.

### Codex Reads Only Part of a Long File
Codex shows the model about 12,000 tokens of one command's result. What is longer loses its middle: the model sees a mark such as `…5575 tokens truncated…` there, but Codex's own session record keeps the whole text, so the record does not show the cut. It happens when several files are opened at once, and with one very long file.

- The rules tell the agent to open one file per tool call and to read again what was cut. Nothing in the settings has to change for that.
- To let Codex show more at once, run `/crabshell:sync-hosts` once on each PC and start a new Codex session (v21.250.0). With automatic sync on, the first session of a new version does it. It adds this line at the top of `~/.codex/config.toml` and keeps a backup beside the file:

  ```toml
  tool_output_token_limit = 40000
  ```

  With it, five documents of 70,297 bytes opened by one command reached the model whole (tried with Codex 0.180.0). Long results then fill the conversation faster. The setting is described in the [Codex configuration reference](https://developers.openai.com/codex/config-reference).
- Your own choice stays: when the file names this setting anywhere, commented out too, nothing is written. For Codex's own limit put `#` in front of the line. Do not delete it: the next sync would add it again.

### Rules Not Being Injected
1. Check the project root for `CLAUDE.md` or, if it is absent, `AGENTS.md`.
2. Look for the `## Crabshell Rules (Core Principles Alignment)` marker (`## CRITICAL RULES (Core Principles Alignment)` in a file last updated before v21.242.0)
3. Check `.crabshell/memory/logs/inject-debug.log` for errors
