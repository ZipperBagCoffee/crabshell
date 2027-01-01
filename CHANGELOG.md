# Changelog

## [21.250.0] - 2027-01-01

### The sync sets how much of a long result Codex shows the model (H044)

- **What went wrong.** Codex shows the model about 12,000 tokens of one result and cuts the middle out. One line in Codex's own settings raises that, but it had to be put in by hand on every PC.
- **The sync puts it in now.** When `/crabshell:sync-hosts` or the automatic sync runs and Codex has Crabshell, it adds `tool_output_token_limit = 40000` as the first line of `~/.codex/config.toml`. It keeps a backup beside the file and says what it did. The `install-codex` script does the same.
- **Your own choice stays.** When the file names this setting anywhere, in a profile or commented out too, nothing is written.

### What to do

- Update the plugin and run `/crabshell:sync-hosts` once on each PC. With automatic sync on, the first session of the new version does it. New Codex sessions use the setting.
- To have Codex's own limit back, put `#` in front of the line. Do not delete it: the next sync would add it again.

### Limits

- Long results fill the conversation faster.
- On a PC where automatic sync is off and nobody runs the sync, the setting is not added.
- Tried on Windows with Codex 0.180.0: an 83 KB file opened by one command reached the model whole.

## [21.249.0] - 2027-01-01

### Skills are read to the end, and a mistake comes with a cause you can test (D253)

- **What went wrong.** Codex opened a skill and read only part of it, and skipped steps that stood in the rest. Two reasons were found in its session records. The skill said "open the document that fits the problem", so the agent took few of them. And Codex shows the model only about 12,000 tokens of one result: when several files were opened together, the middle of them was cut out, and the agent went on without reading it again.
- **The rule says how to read.** The agent reads a skill, and every file the skill sends it to for the work ahead, to the last line, one file per tool call. Where a result says it was cut, it reads the missing part before it acts. Subagents get the same rule.
- **`making-skills` writes skills that are read whole.** A file every job needs is named by its path in the first step, and the step says where the work starts. What is fixed and what is free stand on separate lines. A short form of a check says that it is not the full check. The skill is tried on the model that will use it, and how much it read is counted from the session record.
- **When you point out a mistake, you get a cause and not only an apology.** One sentence of apology. Then, for each failure on its own: what happened, from the record; the condition that led to it and can be changed, or "cause unknown" where the record does not show it; and the one change that would stop it, with the run that would show whether it does.
- **After a conversation is shortened, more skills are named.** On Claude the reminder to open skills again missed a skill kept outside a `skills/` folder and one read with a shell command such as `cat`. Both are named now.

### What to do

- Update the plugin on every host and start a new session. In Codex, approve the hooks in `/hooks`.
- If you use long skills in Codex, you can raise how much of one result it shows the model. See "Codex Reads Only Part of a Long File" under Troubleshooting in the [user manual](USER-MANUAL.md). The plugin does not change this setting for you.

### Limits

- **Reading, as tried.** GPT-6.3 Astra did the first step of one 3D job. With the skill as it was it read 32 to 79% of the three part documents, in three runs. With the files named in the skill it read 100%, in three runs. With the new rule and the old skill it was shown all 13 documents whole, in three runs; an earlier wording that said "one file per command" still lost parts in all three, because the agent bundled the commands into one call. Other jobs and models were not tried.
- **Reading is not doing.** These runs show that the text reached the model, not that the finished work got better.
- **The cause, as tried.** In a made-up job with two planted omissions, Claude gave all of it in both runs, one of them with an earlier wording. Codex gave a short apology, the facts from the record and "the record does not show why" in two runs out of two, but named no run that would test its change. Ask "how would we test that?" when it is missing.
- On Claude the reminder names a skill only when the command printed the file. A skill searched with `grep` is not counted as read.

## [21.248.0] - 2026-12-31

### Skills start with the steps that must not be skipped, and a new skill gets them too (D252)

- **What went wrong.** An agent opens a skill and still skips steps, or does them in name only. The records of several projects show it: the check of a skill was written down as fine while the screens, captures or comparisons it asks for were never made.
- **Every Crabshell skill now has a `## Must Do` list near its top.** One to five steps, taken from the skill itself. Each says what to do and what it leaves that you or someone else can open: a file, a table, a command's output. A step the job does not need is skipped with its reason.
- **A step that compares now counts.** "Compare the new lines with the reference" let the agent hold one line against one line, and each looked fine. The step now says: put the whole result and the whole reference together, count or measure in both what was asked to match, correct what is clearly off in that, and count again. What you want different from the reference stays different. `verifying` says it for the check at the end as well.
- **A new skill, `making-skills`, for Claude, Codex and agy.** Ask for a new skill, or for the steps to be added to one you have. It takes the steps from the skill's own text, names every step that is new, keeps a copy of a file git does not track, and tries the skill once in a fresh session or worker.
- **On Claude, a new skill file without the list gets a reminder.** The notice that already appears when rules are written gets one more sentence when the skill file is made with the file-writing tool and no step stands under the heading. A skill file written by a shell command is not seen. The sentence does not appear when an existing skill is only edited, and it says to leave the text alone when you gave it word for word.
- **Two skills have a step they did not have before.** `search-memory` searches once more with `--deep` before it says that nothing was found. `search-docs` on Claude and agy opens a found document before it says what was decided.

### What to do

- Update the plugin on every host and start a new session. Skills you wrote yourself are not part of the plugin and are not changed by the update: ask the agent to add the list with `making-skills`.

### Limits

- **What the trials showed.** One dialogue job was done four times with the old skill and four times with the list and the counting step, then judged by a model that did not know which was which. Of 8 known faults, the old skill solved 2, 2, 1 and 1, the new one 8, 6, 5 and 4, in about the same time. What was counted got corrected; what was not counted stayed.
- **The list alone did not make results better.** With the list but without the counting step, the steps were done more often and the results stayed the same: in the dialogue job 1.5 faults solved on average against 2.0, and a screen job was already near full marks without it. The list and the counting step were not tried apart, so how much each adds is not known.
- The counting step was measured on that one job. For the other skills it is carried over, not measured.
- Nothing is blocked. When a step was skipped, say so.

## [21.247.0] - 2026-12-30

### Asked to match a reference, the agent corrects the differences while it works (D251)

- **What went wrong.** You ask for something to be made by comparing it with a reference: a model, a screen, lines of dialogue, a ported feature, a document. The agent opens the reference, puts a screenshot beside it and goes on without using what it saw. The records of several projects show that the comparison was handed in as a result and did not decide the next correction. The old rule helped this along: it said to open the reference before starting, and after that only the check at the end came.
- **The rule now covers the time in between.** The agent settles what must match and what must stay as it is. Before it accepts a candidate, builds further on it or puts parts together, it compares the current result with the reference under the same conditions, corrects the difference that matters most to you and compares again, also what already matched. An attempt that fails is taken back and another way is tried. It stops when what you asked for matches, and says what still falls short.
- **A comparison sheet or a list of differences is not the result.** Someone who only reviews gives the difference back to whoever makes it, and the coordinator looks whether it was corrected before other work builds on it.
- **Not every difference becomes work.** What you want different stays different. The rule holds when you ask to match a reference or to work by comparing with one, not when you give one for ideas.
- **Workers get the same text.** Subagents on Claude and Codex get this rule word for word, as the agent that starts them does.
- **Looking again after a correction is allowed.** Workers were told to look once per batch at what they make; it now says once per batch of changes.
- **Two skills follow it.** `verifying` no longer takes over a difference the agent knows of and can still correct: that is corrected first, and the check at the end stays a single one. In `discussing`, the criteria for such work name what in the result must match and what must be kept, not that a comparison is made.

### What to do

- Update the plugin on every host. A session that is already running keeps the old rules until it is started anew.

### Limits

- **What trials showed.** The same jobs were done under the old and the new rule, each asked for only with "compare with the reference", then measured by a script or judged by a model that did not know which rule was used. Claude matched two game screens more closely with the new rule: 7, 7 and 5 of 10 listed differences solved, against 4, 1 and 1. At a glance all six results looked nearly like the reference; the gain was in details such as borders, marks and text widths. On a 3D face and on rewriting dialogue the results do not show that it helps. Codex did the screens and the dialogue once under each rule, not the face, and no difference was seen. Everything solved and nothing broken in these three jobs: 2 of 10 runs with the new rule, 1 of 10 with the old one, too few to count as proof. Correcting a document and porting a feature went equally well under both.
- In these short jobs the agent compared and corrected on the screens and the face under the old rule too. Going on without the reference showed only in the dialogue job, and there it stayed: under either rule the agent hardly opened the reference again in the second half. When that happens in your work, name the part that is off.
- Claude works longer with the new rule: in these trials about an eighth more time for the screens, and about half as much again for the face and the dialogue.
- Not shown yet: what it does over a long project. The longest trial run took 36 minutes.
- Nothing is blocked. When the agent goes on without correcting, say so.
- A subagent starts with about 1,100 more characters of rules. The room for its starting text is limited, so when you wrote a lot, a few more of your messages are only named with the file that holds them, and the project's constraints are cut shorter. A brief file sent through Orca or `codex exec` has no such limit.

## [21.246.0] - 2026-12-30

### When you reject the way something was made, it is started over instead of patched (D250)

- **What went wrong.** You reject how something was made, and the next result comes out the same way, again and again. The records of a real project show why: your objection was turned into a list of faults to fix, and the next attempt worked on the rejected files.
- **The agent now starts over, the first time you say it.** A new worker begins in a new folder beside the project. The folder holds only what was named for it: the accepted parts, the originals and the start file. It has its own git history and its own `.crabshell`, so neither the rejected result nor the records of the old attempts are in it. The worker gets a short brief: what to make, what to start from, which way was rejected and why, and the first part to make before it stops to be looked at. Your own messages are added to it word for word. A small flaw ("the left sleeve is 2 cm too long") is still fixed in place.
- **A new skill and a new command do this.** The skill `starting-over`, for Claude, Codex and agy, runs `scripts/start-over.js`. The rejected files stay where they are in the project, neither moved nor deleted, and the command refuses to copy one of them, also when it comes in through a link or as a copy with another name. It changes the old folder's path to the new one in the copied text files and lists what to look at before a worker starts, such as a line that names a file which did not come along or one that still leads back to the old folder. With `--return` the accepted files come back into the project. What was there is kept as `.bak`, and when one of the files changed in the project meanwhile, nothing is written and the file is named.
- **A brief no longer leaves out your messages because they are long.** Together with the ticket's criteria they had to fit into 9,500 characters, and what did not fit was only named. That limit is gone for a brief file. It stays for subagents, because Claude Code moves longer text into a file.
- **What you said last stands first.** Your messages since the agent last handed work on stand above the agent's own list, and with them the question the worker settles before it reads that list: do they reject the way the thing was made, or ask for corrections? If they reject it, the worker does not patch the rejected result. It starts from the right point when that is at hand, and says so when it is not. Your older messages are in an appendix at the end. When another session hands the same brief on, the messages in it stay. The agent that hands the work on is reminded of the new skill as well.
- **Only what you said and what still holds goes in.** Lines that Orca types into the session by itself ("You have 1 orchestration message …") no longer count as your words; one you quote stays. A condition struck through in a ticket is left out of the brief.
- **Someone else looks first at a result you sent back.** This holds for a result judged by eye, such as a model, a picture, an animation, an effect or a screen, that you sent back before or whose way of making was changed. Someone who neither made it nor directed the making compares it with the original and your own words, and may answer that every candidate falls short. A shortfall that is still there is a missed goal, also when the maker wrote it down, and is no longer handed over as done with a note.
- **Out of Scope holds only what you excluded.** An exclusion the agent thinks of is a proposal to ask you about, not an entry in the discussion.

### What to do

- Update the plugin on every host.

### Limits

- The agent decides whether you rejected the way or pointed at a flaw. The rule, the reminder and the question in the brief help it see the difference; nothing is blocked. When it does not start over, say so, or call the skill yourself.
- The new folder does not lock the old one. A worker that knows the old path can still open it, and one of your own messages may name that path.
- In a copied script, a path that is put together from pieces is not found, so it is neither changed nor listed. Compressed files are not searched for the old path; the command names zip, gzip and zstd files, so that someone can look.
- In a session that was already running, the first brief after the update has all your messages at the top, because nothing recorded yet what was handed on before.
- When a ticket's criterion is struck through together with its number (`- [ ] ~~AC2: old~~ new`), the new text after it is left out of the brief too. Written as `- [ ] AC2: ~~old~~ new` it stays.
- A brief sent through Orca has to fit into one request, 1 MB. Over that, the older messages give way to the path of the file that holds them all; in a new folder the ones that do not fit are named for the worker to ask about.
- On a host that cannot start another worker, the agent makes the first look itself, and the report says that nobody independent has checked the result.
- Not shown yet: that this ends the repetition in a long project. In small trial jobs the workers of version 21.245.0 also started anew once your words stood in their brief, so these trials show no gain over it.

## [21.245.0] - 2026-12-28

### On agy, what you type while it works is kept too (D249)

- **What was wrong.** Version 21.243.0 said that handed-out work carries your messages word for word. On agy that held only for the message that starts a turn. What you typed while it was working was not recorded, and neither was anything from before the update. In one real session 40 of 86 inputs were missing from the briefs.
- **Your messages now come from agy's own record of the session.** That record holds every input, also the ones typed in between and the ones from before an update. A long message that agy cuts in the short record is taken from the full one.
- **After agy shortens a conversation, the model is told where your messages are.** agy's summary lists the requests of the part it just cut, so an earlier correction can drop out of it. Before its next step the model gets one line with the file that holds every message, and is asked to read the ones about the work in hand.

### What to do

- Update the plugin on every host. An agy session that is already running gets its earlier messages back as well.

### Limits

- agy does not record who sent an input. Notices that another program types into the session stand among your messages, and the text says so.
- Having your words does not make a worker follow them. They stand in front of it; that is all this ensures.
- Checked on the record of a real session and through the hook programs, not yet by typing into a live agy session.
- The memory agy keeps (`logbook.md`) still comes from agy's short record, so a very long message or answer can be cut there.

## [21.244.0] - 2026-12-28

### When a conversation is shortened, Codex gets its context back and the skills in use are opened again (D248)

- **Codex got nothing back.** When a conversation grows long, the host shortens it to a summary. Crabshell then gives the model the project goal, the work in hand and the memory again. On Codex that text never arrived: Codex takes no text from the two hooks that sent it, and reported both as failed. The hook that Codex does listen to stayed silent, because the first two had noted the job as done. It now sends the text itself, after every shortening. The `PreCompact Failed` and `PostCompact Failed` lines are gone.
- **The skills in use are named.** On Claude and Codex the model now also gets the names of the skills it opened before, with their folders, and is asked to open the one it needs again before the step that uses it. A session that opened no skill gets nothing more. agy does this itself since 1.6.2.
- **The rule says when to open a skill again.** It said "once per task". It now adds: and again after the conversation was shortened.
- **The last check of a skill looks at the skill, not only at the result.** The checker opens both again. A step that is missing, or that nobody can see was done, is a mismatch; a different wording or format is not. When a reviewer checks the work anyway, the reviewer makes this check too.

### What to do

- Update the plugin. In Codex, open `/hooks` in a new session and approve the Crabshell hooks.

### Limits

- Opening a skill again does not guarantee that every step is followed. In short trial jobs on Claude the version before this one followed the skill as well, so a gain in results is not shown; what is shown is that the skill is opened again and that Codex gets its context.

## [21.243.1] - 2026-12-28

### The automatic sync no longer takes Crabshell out of agy without putting it back (D247)

- **Why it happened.** Codex on Windows treats a hook as unfinished while a process it started is alive. It waits until the hook's time limit, reports the hook as failed and ends that process. A sync started from Codex was therefore cut off every time. Cut off between removing the old agy copy and installing the new one, it left agy without Crabshell, and the next sync took that for an agy you never installed it in.
- **A sync started from Codex runs to its end.** On Windows it now starts outside the hook, through PowerShell. The Codex session gets its memory and rules, and the sync goes on even when Codex is closed. Starting it takes a few seconds, once per new version, so the time limit of the Codex `SessionStart` hook is 30 seconds instead of 10.
- **A sync that is cut off repairs itself.** What a sync takes out of a host is noted in `~/.crabshell/host-sync-removed.json` until it is installed again. The next session start finishes the job. A host you took Crabshell out of yourself is left alone.
- **Codex is not reinstalled for nothing.** When Codex already has this version and only an old skill link is left, the link is updated and the plugin stays, so your hook approval is not put at risk.
- **You are told about the approval.** Codex runs the hooks of a new version only after you approve them. The sync result and the notice at the next session start now say so and name the place, `/hooks`.

### What to do

- Update the plugin. Then start a new Codex session, open `/hooks` and approve the Crabshell hooks. Until then a plain `codex exec` runs without Crabshell and only prints `hook: SessionStart Failed`.

### Limits

- On a computer so busy that the start takes more than 30 seconds, that Codex session still begins without Crabshell's memory. Nothing has been removed from any host by then, and the next session tries again.
- The approval itself stays yours: Crabshell does not give it for you.

## [21.243.0] - 2026-12-27

### Handed-out work carries your own words, the ticket and the skills (D246)

- **Why it went wrong.** Agents passed on their own summary of what you said. Conditions, review notes and steps of a skill were dropped, and a remark came out as a ban nobody gave. Crabshell's own rule had a part in it: since 21.206.0 it told agents never to quote you, in briefs too. In a real project the first brief for each ticket named the ticket and the skill; the follow-up briefs, written from memory, mostly did not, and lost steps.
- **A subagent gets your messages.** On Claude and Codex every subagent starts with the messages of the session, word for word, numbered and with their time. On Claude only what you wrote counts: another session's message or a task report is left out. Codex does not record who sent a prompt, and the text says so. A message that does not fit is never cut. It is named with the file that holds it whole, to be read before the work starts.
- **A brief file gets the originals just before it is sent.** This works from Claude, Codex and agy, for `orca orchestration worker-start`, `task-create` and a `send` that gives work, and for `codex exec` reading a file. Your messages go under the brief's heading. When the brief names a ticket, that ticket's criteria and the skills its plan lists go there too. Sending the file again does not add them twice.
- **The rules say who wins.** Your messages say what is wanted. Where a brief reads them differently, the worker follows your messages and reports the difference. Its role and its write scope stay as the brief says, and a message about other work does not widen its task. A correction is fixed wherever the same cause holds, and does not become a ban, an exclusion, a zero count or the opposite extreme.
- **Documents, commits and replies still do not quote you.**

### What to do

- Update the plugin on every host. A project's rules section is brought up to date at the next session start. Workers already running keep what they had.

### Limits

- Not covered, only asked for by the rule: a brief whose path stands only in a prompt (`agy --print "read brief.txt"`, often started from a `.ps1`), and a message to a subagent that is already running. A brief written by the same command that sends it is not changed; the agent gets the path of your messages instead.
- A brief that git tracks and a `.crabshell` document are not changed.
- When a ticket itself states a wrong criterion, the worker gets that wrong criterion. Your messages beside it are what shows the difference.
- Orca names a task after the first line of its brief. A brief without a `#` heading gets the added block first, so give such a task a `--task-title`.
- Your messages are kept with the session's other state in `.crabshell/memory/session-state/` and stand in the brief files, so whoever reads a brief reads them.

## [21.242.1] - 2026-12-26

### agy web search works again, and a failed sync is not taken for a finished one (D245)

- **agy no longer asks because of Crabshell.** Before every tool call that no guard blocked, the agy hook answered "ask", which tells agy to ask you for approval. `agy --print` cannot ask, so it refused the web search and ended with an empty answer. The hook now gives no opinion and agy's own permission settings decide. What the guards block stays blocked.
- **Another copy's failure no longer stops the automatic sync.** When a host could not be updated for one installed copy of Crabshell, the next copy of the same version took that failure for a finished sync and never tried. Each installed copy now tries once per version unless every other host is already up to date.
- **The install tests leave your setup alone.** The test that installs Crabshell into a temporary Claude profile started the automatic sync against the real agy and Codex and left its failure in `~/.crabshell/host-sync-state.json`.

### What to do

- Use agy 1.5.30 or later (`agy --version`; `agy update`). An older agy refuses every tool call when a hook gives no opinion.

### Limits

- A copy whose own sync failed, for example because Codex was running, does not try again by itself. Close Codex and run `/crabshell:sync-hosts`.

## [21.242.0] - 2026-12-26

### Calm, evidence-first instructions (D244)

- **The reset checks before it reports.** Typing a reset keyword (`아시발멈춰`, `BRAINMELT`) still stops the work, sends the agent back to the project's rules file and asks for a direct statement without excuses. The text no longer assumes that a rule was broken. The agent first checks its recent turns and tool outputs against the rules. When a rule was broken it names the rule, the turn, the phrase and the cause; when the evidence shows none, it says that plainly instead of making one up. The alarm tag and the words in capital letters are gone.
- **No threat in the rules.** The No sabotage rule ended with a mention of legal risk. It now ends "that is sabotage and is not allowed." Everything it asks for and forbids is unchanged, for workers too.
- **A plain heading for the rules.** The rules section in `CLAUDE.md`, `AGENTS.md` and `GEMINI.md` opens with `## Crabshell Rules (Core Principles Alignment)` instead of `## CRITICAL RULES (Core Principles Alignment)`. A file with the old heading gets the new one in place at the next session start. What you wrote above and below the section stays, including when converting `CLAUDE.md` to `AGENTS.md` with `scripts/claude-to-agents.js`. The heading in a converted `AGENTS.md` is the same as before.

### What to do

- Update the plugin on every host you use. A host that still runs an older version does not know the new heading and adds its own rules section on top when it first changes a file of the project. The next session on this version leaves one section again.

### Limits

- Whether the calmer text changes how often an agent invents a violation or gives in to a wrong claim was not measured.

## [21.241.0] - 2026-12-26

### The goal comes first while working (D243)

- **Current Task opens with the goals.** The text an agent gets about the work it holds (after a shortened conversation, at a session start and when the work changes) now starts with the project's goal, what this work is for, what it adds to the goal and how to tell that the whole is done. Your constraints, the current decision, the unfinished tickets and Out of Scope follow. The detail items (Intent Anchor) and the next criterion are no longer in it, because they pulled the agent to the next detail; the text names the discussion file that holds them. `/progress` resume shows the same text with the record of the work below it, next criterion included; under `--max-chars` the record keeps up to half of the room. After a shortened conversation the agent is told to check first whether what it was doing serves the goal, and to change it if it does not. A worker gets the same text without the project goal line, which it already has beside it.
- **The goal rule covers working alone.** The rule about handing out work is now **Goal first**: every next step is picked because it brings the goal closer, not because it is next in a list. What it said about handing out work stays.
- **Finished work that is not committed is asked about.** The rule again says that when a project has no commit rule of its own, the agent asks at the end of the work whether to commit the verified changes, and says in one line what the commit would hold.
- **An empty section is read as empty.** When a heading of a document stood directly under an empty section, the checks and this text took the next section for its content; an empty Plan could pass for a filled one.
- **A wrong Intent can be corrected.** The discussing skill treats a discussion's Intent like the rest of its body, since every agent on the work now reads it.

### Limits

- Seen in staged conversations and short real sessions, not in a real work of several days.
- After an update Codex asks you to approve the plugin's hooks again (`plugin contents changed; hook approval required`, Codex 0.180). Until you do, Crabshell does nothing in new Codex sessions.

## [21.240.0] - 2026-12-26

### Word lists, tone judgement and special cases are gone (D242)

- **Memory is found by your words alone.** A message you type is compared with the logbook the way the document search does it: by whole words, also without their Korean particle. The best entries, three at most, come with it. The lists of agreement, thanks and order words are gone; what stays is the document search's own short list of common English words and Korean particles, so "IT?" is read as the word "it". "DB?" still finds "DB는", and "배포했어?" finds the entry on "배포", because a Korean word starts with its stem. What is different: a thank-you brings a record when one holds that word.
- **Nothing guesses whether you asked, ordered or stopped something.** The first message of a session prepares the memory files whatever it says. The notice that asks for a pending memory save reads the same for every message: when you asked something it is answered first, otherwise the save comes first. After a save that was skipped, the save comes first.
- **The rules file is made at the first file change.** `CLAUDE.md` (Claude) or `AGENTS.md` (Codex, agy) used to get the rules at the first request for work. Now they are written when a tool call, a shell command included, first changes a file of the project and no instruction file the host reads holds them. In a project with an `AGENTS.md` and no `CLAUDE.md`, Claude writes them into `AGENTS.md`. Until then each session gets the rules at its start. A file that already holds them is brought up to date at session start. A session with only questions still leaves no such file, unless a command it runs names a file to write (`check || echo missing > note.txt` counts as a change even when the second part did not run).
- **Interruptions are not recorded.** `completion-control.json` is no longer written or read, and the "Last Work Record" text is gone from session start and compaction. The task the session was working on still comes back. The Stop hook blocks nothing; on Claude it still asks its one question before an answer ends.

### What the checks before a write do now (D242)

- **Investigation documents only.** `## Constraints` is asked of `I###` documents, as a heading. A file kept beside them, such as raw notes, is written without it.
- **Files outside the ticket.** A file passes when the active ticket or hotfix names it or its folder (two levels or deeper), when it is the `.bak` copy of such a file, or when git ignores it. Two exceptions are gone: a copy with another ending (`a.js.old`), and removing a temporary folder in a worktree that the ticket records. Name it in the ticket or let git ignore it.
- **One short reader for shell commands.** The three checks that look at shell commands (documents, files outside the ticket, another project's `.crabshell`) now use the same reader. It knows redirects, the common writing commands and cmdlets, `[IO.File]` calls, and code handed to `bash -c` or `powershell -Command`.
  - Newly refused: a file outside the ticket whose path stands in a Bash variable set in the same command; a write into another project's `.crabshell` after `cd` into that project by its full path, through a PowerShell variable, or with `[IO.File]`; a document written with `[IO.File]` and `$PWD`.
  - No longer refused: the writes under Limits.

### Session logs are kept, and only an installed plugin syncs (D242)

- **Nothing is deleted from `sessions/`.** A session log not written for 30 days moves unchanged to `.crabshell/memory/sessions/archive/` when a Claude session ends or `clean-memory` runs; Codex and agy leave it where it is, and the deep search finds it either way. Before, a log older than 30 days was deleted, and so was a smaller one of the same session. `search-memory --deep` reads the archive too, newest first, five matches per log file, and says how many more a file holds (Codex does not show that number).
- **A copy of the plugin never installs itself.** The automatic sync to Codex and agy runs only from the folder where a host keeps its installed plugins. From any other copy, run `sync-hosts` yourself.

### What to do

- Update the plugin as usual. An old `completion-control.json` in `.crabshell/memory/` is not used any more and can be deleted.

### Limits

The checks read the text of a shell command. A write they do not see passes.

- **Seen before this version, not any more:** code handed to an interpreter (`node -e`, `python` with `-c` or a heredoc, `ruby`, `php`, `deno`, `perl`) and `perl -i`; `find -exec`, `find -delete` and `xargs`; `patch`, `dd`, `truncate`, `rsync`, `install`, `scp`, `chmod`, `tar` and `wget -O`; a redirect inside `cmd /c`; in PowerShell `StreamWriter`, `Export-Csv`, `Compress-Archive`, `Export-Clixml`, `Invoke-RestMethod -OutFile` and the new name in `Rename-Item`; a command behind `nice`, or behind `sudo` or `env` with options; an option written together with its value (`curl -oa.js`, `sed -i -es/x/y/ a.js`); a path that starts with `$(pwd)`; a loop over file names; a relative path after a `cd` that cannot be read.
- **Not seen before either:** `git` subcommands, `unzip`, `del` inside `cmd /c`, a command behind `timeout`, a cmdlet that gets its files from the pipeline, names that come from another command's output, a path to a neighbouring project written with `../`, a variable set in an earlier command, files written by a program the command runs, and on Codex and agy a PowerShell line whose only commands are aliases without a named parameter (`sc`, `ni`).

## [21.239.3] - 2026-12-25

### The past records a message brings fit it (D241)

- **A word counts once.** A Korean word with a particle was searched twice, as typed and without the particle ("가드를" and "가드"), so an entry that only repeated that word could push a better match out of the three that are shown. Each word is now searched in one form: without its particle or form of 하다/되다, or as typed when it names nothing. Between entries with the same score, the one that holds the word as you wrote it comes first ("우편함" before "우편", "호감도" before "호감"). The double count came in with v21.239.2. A noun that ends in 요 is read as a noun ("좋아요를" looks for "좋아요"), and Korean text stored in decomposed form is found too.
- **A longer reply brings nothing either.** "sounds good", "yes, go ahead" or "네 그렇게 해주세요" used to bring unrelated records once they had ten characters or more. A message made only of common words of agreement and thanks now brings none at any length. One of that length that names something ("commit and push", "지금 바로 배포해주세요") or asks something, with or without a question mark ("우리 언제 배포해요", "이거 승인해도 되나요"), is searched as before.
- **What another session wrote is found.** The prompt hook took the current end of the logbook for what the session had already received, so an entry another window added after the session started was never brought up when you asked about it. Each session now records the entries it really received: those its start or its compaction carried, those a message brought, and the summaries of its own conversation. Everything else can come up. The same holds on Claude, Codex and agy. After a compaction the record starts again with what the compaction carried, so an entry an earlier message had brought can come up again.
- In a session that was already open when the plugin was updated, an entry it received at its start can come up once more.
- **Not covered yet.** An entry on "우편함" still falls behind three entries that name "우편" twice each. A question without its mark that holds only a word of agreement as its subject ("are sounds on") is taken for a reply. Some thanks ("Many thanks!", "정말 감사드립니다") still bring records.

## [21.239.2] - 2026-12-25

### Sessions that only asked questions are saved too (D240)

- **Every session is kept.** When a session ends, its conversation is saved and queued for the summary in `logbook.md`, whatever you asked for. Until now a session was dropped when it held no request for work that the plugin recognized and no changed file: questions, reviews and looking into a cause left nothing behind. This holds on Claude (session end) and on agy (each finished answer).
- **Why it was so.** v21.107.0 added that check on its own, and v21.195.0 copied it to agy. Nobody had asked for it.
- The rest of saving is unchanged: on Claude the summary is written when the queue reaches `deltaMinBytes` (20 KB by default), so several short sessions are summarized together. Nothing is saved for a session without a message from you or with a transcript that cannot be read.

### Memory and rules no longer go missing without a word (D240)

- **A session that holds a ticket or discussion gets the recent memory too.** Since v21.222.0 such a session got only its work at its start and after a compaction: the recent logbook, the previous summary, pending summaries, unreflected replies, the knowledge list and the document digest were dropped, and nothing said so. They now share the same 9,500 characters by the existing order, and a part that does not fit is named on the "Left out" line. In such a session the recent logbook leaves room, at most half of its own, for the knowledge list and the list of open discussions, so a full logbook does not push them out. Codex's compaction context had the same gap; its memory is now built for the room that is left instead of being cut through the middle, and a long document list takes at most half of that room and keeps both ends. Codex records the held work as sent only after that context is built, and a broken entry in `memory-index.json` is skipped instead of costing the session its whole context. A summary written as one long line is cut inside the line instead of leaving its heading alone, and a part of which only the heading would fit is named as left out.
- **The prompt hook knows what the start carried.** Logbook entries that the start of a session holding work left out can come up as snippets, and those it carried are not sent again.
- **A new project gets the rules from Claude's first session.** Claude Code reads `CLAUDE.md` before the session start hooks run, and Crabshell makes that file at the first request for work, so the first session ran without the rules. While the project files Claude reads (`CLAUDE.md`, `.claude/CLAUDE.md`, an `AGENTS.md` they import, or `AGENTS.md` alone when neither the project nor a folder above it has a `CLAUDE.md` or `CLAUDE.local.md`) hold none, `session-rules.js` sends them at session start, after `/clear` and after a compaction, in two pieces because Claude Code passes one hook's text whole only up to 10,000 characters. A project that already holds rules, current or older, gets nothing new, and a session with only questions still makes no `CLAUDE.md`.
- **Short questions find memory.** A prompt under ten characters and words of two letters were skipped, so most short Korean questions found nothing. Such words are now search words too, without their particle or a form of 하다/되다 ("배포했어?" looks for "배포"), and "DB" is found in "DB는". In a prompt of ten characters or more, every word of three or more characters that is not an English stop word is still looked up as typed. A short reply or order without a subject ("응 해", "ok go", "감사합니다", "수정해줘") brings no memory; with a question mark it is read as a question ("배포해요?" looks for "배포").

## [21.239.1] - 2026-12-25

### Every session start makes the `.crabshell` folder (D240)

- **The folder is there from the start.** On Claude, Codex and agy a session start makes the project's `.crabshell` folder when it is missing, whatever the session is for, so its records have a place from the first tool call. In a session that was already open when the plugin was loaded, the next message makes it (`scripts/init.js` `ensureStorage`).
- **Why it was gone.** v21.107.0 took this out of the session start, and since v21.238.1 a session that only asked questions made no folder at all, so nothing was recorded there. Nobody had asked for that: a sentence in the user manual that described the earlier change had been read as a requirement.
- As when work was first requested, a project that has a `.gitignore` gets a `.crabshell/` line in it when the folder is made. When `CLAUDE.md` and `AGENTS.md` are written has not changed. A folder that cannot be made is reported on stderr and the session goes on.

## [21.239.0] - 2026-12-23

### Plans, handed-out work and checks stay on your goal (D239)

- **Plans say what you fixed.** The Plan's Approach line opens with the goal in one line and names what you fixed. The method or form the coordinator chose is its suggestion: a worker may replace it when it misses the goal, saying why, and that is no departure from the plan. Criteria name the results you get, what the plan promises and what you fixed, not the form the coordinator chose for them.
- **Handing out work keeps the goal.** A coordinator that splits work keeps the goal of the project and of the discussion in view: the parts it hands out must reach that goal together, and working in parallel or fast never shrinks what gets looked at or tried. When the work is to find or choose something, only what plainly cannot serve the goal is left out beforehand. What comes back is material, and reaching the goal with it is the coordinator's job. Telling a worker the goal is the coordinator's call. Asked to find the best of 216 charts for some data, in parallel, sessions with the earlier text picked three or four charts or chart families themselves and gave each worker one (4 of 4 runs, 4 to 11 charts in all); with this text they handed out 144 and 139 (2 of 2) and chose from the drawings that came back. On that data every run ended with the same kind of chart, and the runs with this text cost more ($6.1 and $6.5 instead of $3.6 to $5.0).
- **Whoever makes something people look at looks at it.** A worker looks at its own result once per batch, as one combined sheet, also when it was started without a ticket. Until now images were left to a separate worker, so the maker never saw what it had made.
- **Checks ask about the goal first.** The `verifying` flow writes the goal as one yes/no question before the expected results. A missed goal is a defect even when every criterion passes, and the report starts with whether the goal is reached. The goal in `project.md` still adds no check items of its own.
- **Rare errors.** A new rule, for workers too: errors are fixed as usual, but the system is not made heavy to prevent one that will almost never happen. It is reported, and fixed when it really happens. An error that came up while the result was used is a defect, however rare it looks.

## [21.238.1] - 2026-12-22

### Rule updates keep your text, and the defects v21.238.0 left (D238)

- **Your text stays.** When the end marker of an older rules section was missing, the update removed everything down to the next `## ` heading, your own lines included. Now a section is replaced only when its end is certain: its own end marker comes before the next heading of level 1 or 2, or its text is one that Crabshell shipped. Otherwise nothing is removed: a current block goes on top, also above an edited copy that has an unedited one below it, and says that it applies where an older copy differs. This covers every heading Crabshell has used (`## CRITICAL RULES (Core Principles Alignment)`, `## Crabshell Rules Adapted For Codex`, `## Memory Keeper Plugin Rules`, `## [MEMORY_KEEPER] Plugin Rules`). Under the last two, which never had this end marker, and in every rules section after the first, only a shipped text counts. An end marker or a `# ` line in a code block is not read as the section's end, rules quoted in a code block are your example, and below a code block that is never closed only a shipped text is replaced. As before, a line written among the rules of the first section, above its end marker, is replaced: write your rules below the marker.
- **The file keeps its form.** The block is written with the file's own line ending and a byte order mark stays, so a current file with Windows line endings is no longer rewritten at every start. A file that is not UTF-8 is left as it is and reported; writing it back would have destroyed its text. A file that holds only `# Project Notes` keeps that line.
- **agy reads two files, and both stay current.** Each of `AGENTS.md` and `GEMINI.md` that already holds Crabshell rules is updated. Rules held only by `GEMINI.md` no longer lead to a second copy in a new `AGENTS.md`. A rule in `GEMINI.md` also counts as a project rule for `[Project]` lines.
- **The first session after an update knows which copy applies.** The rules Codex and agy add to that session now say that they apply over the older copy it has already read. On Claude a file with an edited older copy gets the current block when the session starts, not only at the first request for work; that session still runs on the copy it loaded. A checkout of this plugin keeps its own rules: when its `AGENTS.md` or `GEMINI.md` holds none, Codex and agy give the session the rules in its `CLAUDE.md` instead of the installed copy's older ones.
- **[Project] lines from an edited older copy.** Such a line used to pass as a project rule. It now gets a notice: leave it out when it is Crabshell's own rule, keep it when the user wrote it.
- **A whole title opens its own document.** A title or alias that holds another document's ID ("Fixes found by I129") selected that other document, also with a Korean particle or verb ending after it ("I129 오류 수정해줘"). When the titled document is finished, both are offered. A title that starts with a mark ("/status check") is found and told apart from the same words without it, and in the progress command a title with a file name in it ("Fix app.js") opens its own document before another one that mentions that file.
- **A question leaves nothing behind.** In a project without `.crabshell`, asking a question created the folder, and so did reading files, a guard that acted, an opened skill, a to-do list or a compaction while it was answered; Codex and agy also wrote `AGENTS.md`. Now the folder is made when you ask for work, a file is changed or a document is written, and the first request for work also writes the rules into `AGENTS.md` for Codex and agy (their sessions get the rules at the start either way). What guards did, and which skills were opened, before that point is not recorded, and agy does not show its note about a `.crabshell` folder of another project there.
- **A question with a work verb in it is a question.** "Before we start, what does this repo do?" or "이 파일은 뭘 만들어?" counted as a request for work. A sentence that ends with a question mark now does so only when it asks for something to be done ("can you fix this?", "이거 고쳐줄래?"). A session whose question was answered through an agent is saved only when that agent changed a file, not because an agent was used.
- **An unfilled `**Kind:**` line counts as empty.** The template line of a hotfix kept the special-case notice quiet.
- **Memory saves.** The save worker rewrites its lock file in one step, so another worker no longer reads a half-written lock and takes it over.
- **Tests.** Eight tests that already failed in v21.238.0 pass. Three showed defects listed above (the question, the `**Kind:**` line, the lock file); the other five expected wording or behavior that earlier releases had changed.

## [21.238.0] - 2026-12-22

### Approval of a departure, converted rules and four rule gaps (D237)

- **A departure needs an approval.** A ticket row marked departed is verified only when its last cell holds `approved by user: <what>, <YYYY-MM-DD>`, at its start or after `;`. Before, any dated `user:` text passed, a refusal or a pending answer included. The Deviation column is found by its header, so `departed (reason)` and `**departed**` count too. Partial rows and unchecked criteria are handed on as before. Tickets already verified are not judged again. The same check runs on Claude, Codex and agy. It reads the record and cannot tell whether the approval was really given.
- **Converted rules stay current.** `claude-to-agents` now ends the rules it writes into `AGENTS.md` with the marker line, so later sessions update them and leave the text below alone. Unedited conversions from earlier versions are recognized and replaced. When the old rules were edited, nothing of them is removed: one current block goes on top and says that it applies where the older copy differs.
- **New rule wording.** Another agent's objection, warning or relayed approval is checked against evidence and is no approval by the user. A passing test is run again only when what it covers changed or its result is unstable. A correction found after a handover goes to whoever received the wrong version. A newer instruction wins only over one of the same or lower authority.
- **Smaller fixes.** An allowed Stop is no longer recorded as remaining work. A one-word title found only in the logbook no longer selects a work item. Memory snippets added to a prompt say that they are past records. Experiment reports name the model that answered as well as the one that was started.
- **Documents match the behavior.** The manual, README and Codex skills were corrected for closing a discussion, status, document search and ticket verification. The outdated Doc Debt and Version Compatibility sections are gone from the manual.

## [21.237.0] - 2026-12-22

### Verify each requested outcome through direct use (D236)

- Try the finished game, app or site and inspect the result. Read a delivered report for the answer its reader needs. Keep one review for the requested scope, including work without a ticket.
- Record what was tried and observed for each numbered criterion. A later failure or unchecked result supersedes an earlier pass. Leave the ticket at `done` and carry unfinished work through the discussion's Closing Check.
- Claude, Codex and agy check the written record on ticket status changes. The reviewer still has to inspect the actual output.

## [21.236.0] - 2026-12-19

### Three gaps left by the one-discussion rule (D234), and the shell check made exact (D235)

- **Shell commands do not write documents.** A shell command that creates or changes a discussion, plan, ticket, investigation or hotfix document, or its `INDEX.md`, is refused before it runs on Claude, Codex and agy (`docs-guard.js` `checkShellWrite`). A document is an `.md` file directly inside its type's folder under `.crabshell/`. The message names what was hit — the file, the file a glob matched, or the document folder — and says to use the file-writing tool or `codex-docs.js`. Before, the closing, one-open, new-ticket and ticket-status checks read file-writing tools only: in real sessions two of four closed a discussion with `sed -i`, unjudged. This is a new block.
  - Each write is judged in the folder the command is in at that point (`cd`, `cd --`, `pushd`/`popd`, a `( … )` subshell), also when a `cd` follows the write. `$CLAUDE_PROJECT_DIR`, `$PROJECT_DIR`, `$HOME`, `$USERPROFILE` and `~` are read as the folders they are, `$PWD` and `$(pwd)` as the current folder. A relative document path written after a `cd` that cannot be read (`cd "$(git rev-parse --show-toplevel)"`, an unknown variable, `cd -`) is taken as this project's and refused.
  - Refused: redirects and heredocs; `sed -i` and `perl -i` in any switch cluster (`-ni`, `-pi`, `-0pi`, `-i.bak`); `tee`, `touch`, `truncate`, `dd`, `ed`, `patch <file>`; `cp`, `mv` and `rsync` onto a document or into a document folder; `find … -exec` and `xargs` (also with its own options: `-I {}`, `-n 1`, `-0`) running a writing command or an in-place edit from a document folder or over documents; a writing command behind `sudo`, `env`, `nice`, `nohup`, `exec` and their options; `bash -c`; PowerShell cmdlets, also after `$x =` and inside `if` / `try` / `function` blocks, and, on the PowerShell tool, their aliases; a PowerShell variable set to a literal path; `[IO.File]` write methods (`WriteAllText`, `AppendAllText`, `Copy`, `Move`, …, also their `Async` forms) and a `StreamWriter` opened with `::new` or `New-Object`; code run by node, deno, bun, python, ruby, php or perl that names the path in a write call (`writeFileSync`, `open(…, 'w')`, `File.write`, `file_put_contents`, perl `open(FH, '>', …)`); a glob that matches an existing document.
  - Not refused: reading; `codex-docs.js`; copies out of the project; documents of another project or folder (reached with a literal `cd`, `pushd` or an absolute path); **removing documents** — `rm`, `rmdir`, `unlink`, `Remove-Item` and its aliases, `find -delete`, a removal call in code, also after `cd` or beside other commands (the file tools cannot delete); making a document folder, also from code (`mkdirSync`, `os.makedirs`, `Path(…).mkdir`); files in a subfolder of a document folder (`.crabshell/discussion/archive/…`) and other files under `.crabshell/`; a glob that matches no document; text that only looks like a write (printed by code that runs no command, a node, deno or bun template string, a line or block comment).
- **`apply_patch` run through the shell is a patch.** A shell call whose whole command is `apply_patch <<'EOF' … EOF` is read as the patch it carries (`core/tool-shape.js`), so every guard treats it as that file write; on Codex a new ticket made this way gets the same checks.
- **Codex Add File tickets.** A new ticket made with `apply_patch` Add File gets the Plan, Implementation Details and numbered-criteria checks of a whole write (the hotfix Skills check already applied).
- **Older [User] constraints are pointed to, not copied.** `discussion --from=D###` copies the [User] constraint lines of a discussion made since 2026-12-06 (the day the rule against quoting the user came in, v21.206.0); for an older one, whose lines may hold the user's words as said, the new discussion gets one line saying where they are.
- **Heavy commands no longer slow the hooks.** The shared shell reader re-read a growing word at every character when it checked for PowerShell syntax: one word of 200,000 characters took `writtenShellPaths` 3.9 s in v21.235.0 (the work gate's reading); it now takes milliseconds, and no entry reads a command over 1 MiB. A pipeline of 30,000 stages (6–9 s in v21.235.0) and 20,000 nested parentheses (which made path-guard skip with a stack error) are read in under a second. The time grows with the number of names a command writes: 30,000 names handed to a writing `xargs` take about a second.
- **The same reader in the work gate and path-guard.** What changes there:
  - More writes are seen, and the two guards do not see the same ones. Both: `ed`, `patch <file>`; `find -exec` / `xargs` running `sed -i` or `perl -i`; a tar member lands under its `-C` folder. The work gate only: a PowerShell variable set to a literal path, a cmdlet after `$x =`, `[IO.File]` and `StreamWriter` writes (it still does not read write calls inside interpreter code). Path-guard only: write calls in ruby, php, deno and perl code (perl `-e` code is now read as code); it does not take those PowerShell forms as writes (a path in them gets the read notice or nothing).
  - Fewer wrong readings: options of `sed`, `perl`, `xargs`, `sudo`, `env`, `nice`, `stdbuf`, `time`, `exec` and `cd --` are read by each tool's own grammar, so an option value is not taken for a file and `perl -Mstrict -ne` is a read; the names handed to a writing `xargs` are taken only from what the upstream command's syntax lists (`find` start paths, `grep` files, `ls`, `echo`, `printf`), not from every word before the pipe.
  - Text shaped like a command inside interpreter code is read as a command only when that code runs commands (`execSync`, `subprocess`, `system`, a backtick string in ruby, perl or php); line comments and block comments in that code are not read.

### Remaining limits

- The shell check reads the command text. Not seen: a path the command works out when it runs (a variable inside `node -e` or python code, `path.join(…)`, `$(ls …)` as the target, `$_` in a PowerShell pipeline, `Join-Path`, a parenthesised path, an array or loop variable); names that come from a command's output (`cat list | xargs`, `git ls-files | xargs`, `xargs … sh -c`, `find -exec sh -c`); a shell variable or loop holding a relative name after `cd` into a document folder; files written by programs the command runs; `git` subcommands (`git mv`, `git checkout`, `git restore`); brace expansion (`{a,b}`); `find` or `xargs` starting above the document folders and a whole folder copied over `.crabshell`; `apply_patch` inside a longer shell command (`cd x && apply_patch …`, `bash -c`); `patch` with no file named; a command over 1 MiB; nesting deeper than three levels (`bash -c` in `bash -c` …).
- Known miss, found in review and not fixed: an `[IO.File]` or `StreamWriter` write whose path is written with `$PWD` or `$env:CLAUDE_PROJECT_DIR` and whose call holds no other variable (`[IO.File]::WriteAllText("$PWD\.crabshell\discussion\D001-x.md", "x")`) is not refused.
- Tools not read: the wrappers `timeout`, `busybox` and `eval`; the in-place editors `gsed`, `awk -i inplace`, `sponge`, `ex` and `ruby -pi`; `FileStream`, `[IO.File]::Open`, `FileInfo`, `[IO.Directory]`, `Invoke-Expression` and `Start-Transcript`; perl's two-argument `open`.
- Codex and agy do not say which shell runs a command. A line is read as PowerShell there only when a cmdlet (Verb-Noun) stands as a command word, also inside a block or parentheses, or it has a here-string or `& '…'`; a command with a bash heredoc is read as bash. PowerShell lines without a cmdlet — the aliases `sc`, `ac`, `ni`, `$t > $f`, `[IO.File]::…` alone — are read as bash and can pass. On Claude the PowerShell tool is always read as PowerShell. On Codex the project is the one the call's folder belongs to; the agy adapter does not read the call's folder.
- Refused although no document text changes: renaming or moving a document with `mv`; any file copied or moved into a document folder itself (the name it gets is not read); `touch` or `chmod` on a document folder; a relative document path after a `cd` that cannot be read, even when that folder is another project (use an absolute path or a literal `cd`).
- Run through each host's PreToolUse process (Codex: a captured payload shape; agy: the shape its adapter reads, not captured) and in real Claude sessions; not in real Codex or agy sessions.

## [21.235.0] - 2026-12-18

### File paths with forward slashes (H041)

- New sentence in the Simple Communication rule: every file path in answers and documents is written with forward slashes, Windows absolute paths included (`C:/work/docs/plan.md`). A backslash path does not open when clicked in a terminal. In real Claude sessions asked for a file's absolute path in the same folder, both sessions without the sentence answered with backslashes and both with it answered with forward slashes.
- Commands print paths with forward slashes on every OS: `codex-docs.js` (created document paths), `search-docs.js`, `codex-memory.js`, `claude-to-agents.js`, `migrate-obsidian.js`, `lint-obsidian.js`, `clean-memory.js`, `clean-claude.js`, `clear-claude-memory.js`, `install-codex.js`, `install-agy.js`, `sync-hosts.js`, `guard-experiment.js`, and the newer-version notice in `utils.js`. Hook notices already did.

## [21.234.1] - 2026-12-18

### The Verify flow runs once per discussion (H040)

- The ticket template's Step B read as one Verify flow per ticket: two fresh sessions given only that section answered that a discussion with three tickets runs it three times. It now says the flow runs once for the whole discussion, when the work of all its tickets is done, and that each ticket records what that one run showed for its own criteria — what the pipeline table (stage 3d) and the ticketing skill (Rule 12) already said. Asked again, both sessions answered once, after all three tickets.

## [21.234.0] - 2026-12-18

### One discussion open at a time, closed after one round (D233)

- Only one discussion is open at a time. A new discussion (the `discussion` command, or a discussion file written with a file-write tool) and reopening a closed one are refused while another is open; the message names the open one and how to go on. Claude, Codex and agy. As with the other document checks, a shell command that writes the file (a heredoc, `sed -i`) is not judged.
- A discussion is closed after one round, finished or not. Once every ticket is done, verified or abandoned and each has its verification recorded, the discussion takes no new ticket; a closed discussion takes none either, and its tickets no longer count as active work for file edits.
- Closing no longer waits for a decision per unfinished item. The Closing Check table is now `| Item | Where it went | Result | State | Why not done | Next time | User decision |`: a row left undone says why it was not done and how to do it next time; User decision is optional. A table in the older five columns with rows left is told which columns to add.
- A ticket criterion left undone, or an Intent Fidelity row marked partial or departed, can be handed on with `why: <reason>; next: <how to do it next time>` as well as with a ticket ID or a dated user decision.
- What is left starts in a new discussion: `discussion "title" --from=D001` (several: `--from=D001,D002`) writes a `**Carried from:**` line and a `## Carried Over` table (C1, C2, … with why and next) and copies the closed discussion's [User] constraints. Each carried item needs its own row when that discussion closes, so it is taken up or handed on again with a reason.
- When nothing is open, session start names the closed discussions whose leftovers no discussion has taken up (ID and number of items), instead of the open-discussion list.
- Rule line (Workflows), the discussing and ticketing skills, the pipeline table and the ticket template say the same.
- Existing projects: discussions already open stay open and can be worked and closed as before; a new discussion is refused until they are closed. A Closing Check table in the older columns still passes when no row is left.
- Development: `fixtures/one-discussion` holds two real-session scenarios (a new discussion asked after the round, and in the middle of one); `fixtures/plan-experiments` two-plans setup marks the first plan closed while the second is created.

## [21.233.0] - 2026-12-18

### The session keeps hold of the plan it is working on (D222)

- The work a session holds is now the discussion (and its tickets) its main agent writes, on Claude, Codex and agy. Before, each prompt picked the work again from the user's words: an unrelated topic cleared it at once, and a few shared title words or a pasted document number switched it, sometimes to a finished record from an old logbook.
- The user's words no longer clear or switch the held work. It moves when the agent writes a document of another discussion and ends when the discussion is concluded or abandoned. A worker's writes, a failed write and a deleted document hold nothing.
- The held text is read from the discussion itself: the user's constraints first, then the current record, the Intent Anchor, the unfinished tickets and Out of Scope, so a ticket carries its discussion's conditions. Lines that do not fit are left out whole, with a count and the source. It is sent once and again only when it changed.
- Only an ID or a whole title (whole words) names an item, added once as **Named Item** for reference. Part of a title, a file path or an ID inside a path names nothing. The **Matching Tasks** list is gone; such prompts get the logbook snippets.
- A logbook line is no longer read as a decision change because of words inside a code span or a command option (such as `--changed`).
- The lookup stays on right after a document is edited: Claude and agy refresh the index after a document write, as Codex did. Measured on this repository: about 0.4 to 0.5 s per document write.
- Session start lists the open discussions (ID and title) once, and again after compaction; the list is left out whole when it does not fit.
- A worker gets the held work, and a compaction narrows its document list to it, only in a turn about it (a continuation, an item of the same work named, or one of its documents written).
- `progress resume` shows the same family text and never exceeds `--max-chars`.
- Development tool: `guard-experiment.js --sources name=dir` runs multi-prompt real sessions (with compactions) against one or two plugin sources and reports each turn's held work and added text; `fixtures/plan-experiments` holds four scenarios.
- First start after the update re-reads every record file once (the reader version changed).

## [21.232.0] - 2026-12-18

### Expected results for documents, goals, judgment and notes (H039)

- The verifying skill (Claude and Codex) writes down the expected result: for a program what it must do, for a document or slide what its reader must get and which facts and numbers must be right. The project goal only tells what the result is for and what is left out; when the request and the goal disagree, Claude asks.
- Expected results that need judgment become yes/no questions, each from an item of the expected result, with the passing answer and evidence, before the review; the re-check uses the same list and the reviewer adds none. A judgment already made is raised again only when the result or its evidence changed.
- Documents and slides get their own defects: a number or fact that differs from its source, a chart comparing the wrong things, a sentence whose fact or conclusion changes with how it is read, a missing item, overflow, cut text or overlap. Slides are rendered to images and checked as one sheet.
- Defects and notes are separate: a defect found after the review is recorded as work waiting for the user's decision; a note stays in the report and is not offered as work. The rules (Verify and Workflows lines), the ticket template, the ticketing skill and both hotfix skills say the same.

## [21.231.0] - 2026-12-18

### Verification judged against the expected behavior (H038)

- The verifying skill (Claude and Codex) first writes down the expected behavior: the ticket's numbered criteria and the Intent Anchor items and Plan decisions it touches, or, with no ticket, what the request says must work.
- A defect is the expected behavior missing, something that stops or spoils it when used as its user would, or something the change touches that used to work and now fails. Anything else is mentioned in the report only. Before, anything that looked strange by common sense was a defect, so each review could find new issues.
- The check goes on past the first error; a part it could not reach is reported as not checked. Numbers collected are evidence for these questions, not a test of their own.

## [21.230.0] - 2026-12-16

### Tables for items with several attributes (H037)

- Simple Communication now puts items that each carry two or more attributes (such as name, status and place) in a table, one row per item, without being asked. Other lists of three or more parallel items stay bullets (max 4 per group). Before, tables were used only on request.

## [21.229.1] - 2026-12-16

### Project instructions, planned edits and verification (D232)

- Claude syncs rules into an existing project `AGENTS.md` when there is no `CLAUDE.md`. Creating a second file could hide the project's instructions.
- Planning a file no longer authorizes deleting or moving its parent directories. A folder entry such as `src/lib/` still covers its descendants.
- The work gate remembers skills opened earlier in the session across compaction. Memory notices can still request a fresh invocation.
- A numbered ticket needs a final `→ pass` or a recorded handoff for each criterion. A negated or superseded pass no longer counts.
- Removed obsolete predictions from the guard record and corrected decision citations.

## [21.229.0] - 2026-12-16

### Answer review, task selection and guard decisions (D232)

- **Best answer** — Interactive Claude checks the first nonempty answer at Stop on every user-started turn by default, including chat without tools. Set `bestAnswer.mode` to `"tools-only"` for the previous behavior or `"off"` to skip the check. A newer state file stays intact and the hook uses `stop_hook_active` to avoid asking repeatedly.
- **Current Task and memory** — A title or alias match alone no longer selects a document marked `done`, `verified`, `concluded`, `abandoned` or `closed`. An explicit ID or a request to continue the selected task still works. Prompts search the logbook even with a selected task. Task text and snippets share 3,500 characters within a 32,768-character prompt context limit. Only delivered entries count as seen. Resume adds two reminders about interpreting and searching memory only when memory survives trimming.
- **Iterative improvements** — Removed the regressing skills, phase tracker, state handling, guard, reminders and automatic continuation. Use a confirmed discussion plan and tickets for follow-up work. The document watchdog still records writes for the work gate. Codex and agy installers and host sync clean up retired skill links after checking their target and plugin manifest.
- **Rules** — Restored No sabotage, Rows and columns and Memory. Workers receive No sabotage and User's words. Scope & Integrity again keeps the short rule against attributing the agent's standards to the user or project.
- **Guard decisions** — Discussion plans and investigations cite `why` and `userDecisions` from `.crabshell/guard-record.json` and assess whether changes preserve them before weighing costs. `node scripts/guard-record.js --check` warns about missing or invalid decisions on wired guards and notices (exit 0 for warnings alone). A missing wired entry fails the check (exit 1).
- **Work gate** — In a grep pipeline feeding a writing `xargs`, search patterns and option values no longer count as write targets. A standalone Bash `rm` or `rmdir` can clean up one untracked temporary directory directly under a worktree marked active in an open ticket's `## Worktrees`. Its literal name must start with a dot and end in `tmp` or `temp`. The ticket's usual skill checks still apply.

## [21.228.0] - 2026-12-16

### Claude document chores moved into the shared document tool (D231)

- **One command per document on every host (`scripts/codex-docs.js`, `skills/{discussing,ticketing,hotfix}`)**: Claude and agy skills now run the shared document tool once (absolute node and script paths, `--project-dir`, no `cd` prefix) to create a discussion, ticket or hotfix: it makes the folder, assigns the ID, writes the body from the same templates as before (ticket body read from `skills/ticketing/references/ticket-template.md`) and adds the INDEX row. When the shell call is denied, the skills still carry the Write templates.
- **Tickets from the discussion Plan**: a `**Tickets:**` block in the discussion `## Plan` (`- T1: <title>`, indented `- Details:`, optional `- Scope:`/`- Verification:`, numbered `- [ ] AC1:` criteria; parsed by `core/plan-entry.js` `planTickets`) lets `codex-docs.js tickets --parent=D###` create every ticket in one call, after checking every entry first. Duplicate titles in one block are refused; tickets that already exist are skipped. Ticket creation also fills the discussion INDEX `Related` cell, keeping existing escaped links and columns intact.
- **Hosts record documents made by the command (`core/doc-types.js` `documentCommand`/`documentPathsIn`, `adapters/{claude,codex,agy}/post-tool-use.js`, `adapters/agy/hook-contract.js`)**: a successful `codex-docs.js` call (also behind `cd …&&` or `VAR=val` prefixes) records every path the tool printed on its own line as this session's work document, so the work gate lets the next edit through; output of chained commands and failed calls are not recorded. Claude adds no progress refresh on this path.
- **Fixes**: file names use NFC, so Korean titles no longer become decomposed names that Read/Edit cannot open (since v21.93.0); `--skills` items lose a leading `- `, which had let edits skip the skill gate; an INDEX without a trailing newline no longer merges rows; the tool prints `Next: open skills before editing: …`; `lint-obsidian.js` reads escaped `[[file\|ID]]` table links. The tool no longer adds a `User confirmation` check that docs-guard does not have; stricter Details placeholder checks shared with docs-guard are recorded in `.crabshell/guard-record.json`.
- **Measured** (claude -p, sonnet, 3 runs per arm, HEAD 21.227.0 vs this version, same runner): a discussion-led feature task took a median of 250 s → 142 s (cost median $1.97 → $0.89; model turns 44 → 42); a small bug fix took 123 s → 54 s. Single runs vary widely, and the faster arm also made fewer advisor calls.
- **Checked**: tests for the changed files pass (`_test-single-source` S5a/S5b/S7b and `_test-cross-runtime-workflow-restart` fail the same way on 21.227.0); `_test-codex-native-install` passes against a real Codex binary in an isolated home; real `claude -p` sessions with this copy as the plugin created hotfixes, discussions and tickets through the command with no gate block. Not run: a real agy or Codex session using these skills before release.

## [21.227.0] - 2026-12-15

### Prompt cache efficiency improvements across subagents, turns, compaction, and resume (D230, I124)

- **Static-first subagent context ordering (`scripts/core/subagent-context.js`)**:
  - Reordered `buildSubagentContext()` / `fitContext()` assembly so shared static blocks (`Project Root Anchor`, `WORKER_PROMPT_CONTRACT`, `SUBAGENT_CHECKLIST`, `Project Concept`, `Project Goal`) precede dynamic per-worker blocks (`Regressing State`, `Active Worker Task Scope`, `parentTask`), enabling prefix cache sharing across parallel and sequential subagents (2,966 shared prefix chars in E2E verification) while preserving D219's uncut fixed-rule invariant and D226's `trimOrder` (1→5) priority.
- **Session-scoped prompt deduplication with compaction reset (`scripts/core/turn-state.js`, `scripts/inject-rules.js`, `scripts/load-memory.js`, `scripts/core/compaction-context.js`, `scripts/adapters/agy/session-start.js`)**:
  - Added fail-open session-scoped helpers (`PROMPT_DEDUP_STATE`, `filterAnchor`, `filterSessionSections`, `forgetPromptDedup`) in `scripts/core/turn-state.js`.
  - `scripts/inject-rules.js` now emits `buildFirstTurnContext` (`Node.js Path`, `Project Root Anchor`, `Timezone`) once per session (and again only when anchor text changes or after compaction), and suppresses unchanged `workflow` (`## Active Crabshell Workflow`) and `tickets` (`## ⚠ Tickets Need Status Update`) sections across turns via SHA-1 hashing (`1,085c → 0c` on unchanged turn 2, re-emitted `1,085c` after compaction). Stateless calls without `session_id` keep existing fallback behavior.
  - Compaction entry points on Claude (`load-memory.js`), Codex (`compaction-context.js`, `post-compact.js`, `session-start.js`), and agy (`session-start.js`, propagating `compact`/`resume` source) reset `prompt-dedup` so the first turn after compaction re-delivers anchors and active workflow state.
- **Codex duplicate compaction suppression & `SessionStart(resume)` slimming (`scripts/adapters/codex/{post-compact,session-start}.js`, `scripts/core/memory-context.js`)**:
  - Added `COMPACT_RESTORED_STATE` (`COMPACT_RESTORE_WINDOW_MS = 60000`) with `noteCompactionRestored`, `wasCompactionRecentlyRestored`, and `forgetCompactionRestored` in `turn-state.js`. When Codex `PostCompact` restores context, an immediate follow-up `SessionStart(source="compact")` within 60s omits duplicate `buildMemoryContext` output (empty stdout, exit 0) unless `extraContext` rules sync is required; `PreCompact` clears stale markers so fallback stays safe if `PostCompact` never fires.
  - Slimmed `buildMemoryContext(..., { source: 'resume' })` to skip static/bulk sections already present at conversation start (`project`, `previous`, `recent`, `knowledge`, `digest`) and unchanged task/goal snapshots, while preserving another session's unreflected log (`D188_T001` U3/U4), pending notices, changed goals/tasks, workflow, recovery, and notices (`startup 2,162c → resume 533c`).
- **Tests & knowledge**:
  - Added `scripts/_test-prompt-cache-dedup.js` (9 regression tests) and aligned 6 legacy contract tests (`_test-subagent-context.js`, `_test-turn-state.js`, `_test-codex-compaction.js`, `_test-goal-hooks.js`, `_test-progress-context.js`, `_test-rules-and-injection.js`). Updated `.crabshell/knowledge/K006-inject-rules-claudemd-auto-overwrite.md` to current sync behavior.
- **Checked**:
  - 13 test suites passed (267/267 tests, 0 failures) plus live E2E hook verification and `claude -p --plugin-dir .` smoke check; `claude plugin validate .`, `claude plugin validate .claude-plugin/plugin.json`, and `agy plugin validate .` pass with expected warnings.

## [21.226.0] - 2026-12-13

### Rules & worker compression, anti-misuse design principles, and hook/parser streamlining (D229, I121, I122)

- **Always-loaded rules & worker context compression (`scripts/core/rules-text.js`, `scripts/shared-context.js`, `CLAUDE.md`, `AGENTS.md`)**:
  - Compressed canonical `RULES` by **43.8%** (`13,790c → 7,744c`, `AGENTS.md` `17,894B → 11,860B`), removing duplicate/generic rules (`Be Logical`, `Common Sense`, `Depth`, repeated `Verify` copy, repeated `Not run for real`, and mandatory per-mistake rule additions) while preserving all safety, anti-deception, scope-approval, and Verify-flow guarantees.
  - Compressed fixed `SubagentStart` worker injection (`WORKER_PROMPT_CONTRACT` + `SUBAGENT_CHECKLIST`) by **52.4%** (`5,429c → 2,582c`, dropping from 57.1% to 27.2% of the 9,500-char cap) by narrowing `WORKER_RULE_LINES` from 10 to 4 core rules (`Anti-Deception`, `Scope & Integrity`, `Code`, `Skills`).
- **Anti-misuse design & planning principles integrated at net token savings (`scripts/core/rules-text.js`, `scripts/core/plan-entry.js`, `skills/discussing/SKILL.md`, `codex-skills/discussing/SKILL.md`)**:
  - Updated `RULE_CODE` and `discussing` (`Structure`, `Order`, `Analysis`, `Design review`, `Risks`) with cohesion-oriented KISS/SRP, knowledge-level DRY paired with AHA/Rule of Three (replacing the rigid `"no second copy of code"` wording), YAGNI with Knuth's 97% vs 3% measurement rule, Parse Don't Validate / RFC 9413 with declared fail-open boundaries, Kent Beck preparatory refactoring in `Order`, Chesterton's Fence in `Analysis`, and reversibility-proportional `Design review` (`none: reversible internal structure` for low-risk two-way doors while preserving independent same-or-higher-tier review for one-way doors and heavy paths). Zero new required Plan keys or blocking hooks added.
- **Crabshell skill deduplication, fixes & `description` compression (`skills/`, `codex-skills/`)**:
  - Deduplicated the 3x-repeated 1,165-char worktree cleanup procedure into `skills/discussing/references/pipeline.md` (referenced from `ticketing/SKILL.md` and `ticket-template.md`), removed the `discussing/SKILL.md` 208↔210 contradiction, stale repo stats in `ticketing/SKILL.md`, and stray text in `ticket-template.md`, compressed `discussing` interview & `hotfix` purpose, and trimmed model-exposed skill `description` metadata by **33.2%** (`7,742c → 5,172c` across 23 skills), quoting YAML frontmatters containing `:` or `#` cleanly across both `skills/` and `codex-skills/`.
- **Hook, parser, and cross-host logging optimization (`scripts/core/plan-entry.js`, `scripts/core/shell-writes.js`, `scripts/core/work-gate.js`, `scripts/best-answer.js`, `scripts/rule-source-notice.js`, `scripts/transcript-utils.js`, `scripts/adapters/claude/*`, `scripts/adapters/agy/*`)**:
  - `plan-entry.js`: unified `planFieldFilled()` and `planSkills()` on one last-match extractor (`lastFieldLines`/`fieldEntries`) with bullet/placeholder normalization (`TBD`, `- TBD`, `- {skill}: {how}`) and blank-line-separated bullet retention.
  - `shell-writes.js`: added lexical-boundary PowerShell syntax detection (`hasPowerShellSyntax`, preventing Bash `"$@"` false positives while catching PowerShell `@'...'@` / `@"..."@` here-strings so JS `=>` arrows are not misread as redirects) and `$()` substitution parsing inside expandable `@"..."@` here-strings respecting backtick escapes.
  - `work-gate.js`: tightened `namesExactly()` so mentioning a single file no longer opens unplanned immediate sibling files in the same folder (explicit `dir/` entries remain supported), and exempted subagents (`payload.agent_id`) from skill-reopen loops after parent compaction while keeping Stage 3c planned file-scope enforcement intact.
  - `best-answer.js`: added `bestAnswer.mode` (`"tools-only"` default | `"always"` | `"off"`, preserving `ask: false` compatibility) backed by `promptId`-grouped backward transcript scanning (`core/prompt-origin.js` `scanBackward`, fail-open on missing/stale/malformed/truncated transcripts) — skipping zero-tool pure-chat turns (83.5% pass-only overhead in a 371-turn audit) while preserving 37.4% catch-rate tool turns.
  - `rule-source-notice.js`: skips subagent (`payload.agent_id`) writes.
  - Unwired low-conversion `skill-check` (`4/46 = 8.7%`, keeping `skills-loaded` tracking) and 0-fire legacy `regressing-guard` from Claude event dispatchers (`adapters/claude/{pre-tool-use,post-tool-use,post-tool-batch,prompt-expansion}.js`).
  - `transcript-utils.js` & `adapters/agy/{hook-contract,pre-tool-use,pre-invocation}.js`: `lastAssistantModel()` reads `agy` `source === "MODEL"` records; `agy` `hook-contract` propagates `payload.model` across `PreToolUse`, `PreInvocation`, and `Stop`; `agy` `pre-tool-use.js` queues context advisories into `core/notice-queue.js` for `pre-invocation.js` to deliver and log on emission.
- **Known limitations (residual edge cases from independent re-check, recorded for follow-up)**:
  - `plan-entry.js`: backtick-wrapped `` `TBD` `` or an inline skill followed by a blank line and another bullet item can still slip through placeholder/list edge parsing.
  - `work-gate.js`: the documented standalone basename match (`namesExactly`) still allows an unplanned file that shares an exact basename with a planned file in another directory.
  - `best-answer.js`: a synthetic assistant transcript entry missing `message.content` entirely or containing a content block without a string `type` is not treated as malformed.
  - `shell-writes.js`: a Bash heredoc body containing a literal PowerShell-style `@"\n` opener can still trigger PowerShell dialect detection.
  - `adapters/agy/pre-invocation.js`: queued PreToolUse advisories are dequeued and fire-logged immediately before `process.stdout.write`, matching existing `specialCaseLine`/`worktreeLine` ordering.
- **Checked**:
  - 26 regression test suites passed on Windows FS (`_test-plan-first-guards` 50/50, `_test-shell-writes` 71/71, `_test-work-gate` 70/70, `_test-best-answer` 25/25, `_test-rule-source-notice` 32/32, `_test-guard-fires` 12/12, `_test-guard-record` 5/5, `_test-agy-adapters` 7/7, `_test-claude-dispatcher-parity` 10/10, `_test-skill-check` 40/40, `_test-tool-shape` 15/15, `_test-rule-wording` 4/4, `_test-shared-context` 9/9, `_test-subagent-context` 14/14, `_test-rules-and-injection` 14/14, `_test-skill-text-contract` 4/4, `_test-d207-contracts` 5/5, `_test-doc-commands` 79/79, `_test-codex-docs` 7/7, `_test-project-goal` 47/47, `_test-goal-hooks` 59/59, `_test-host-sync` 36/36, `_test-cross-runtime-subagent-context` 9/9, `_test-discussion-close` 27/27, `_test-d-parent-tickets` 20/20, `_test-special-case` 33/33); `node scripts/guard-record.js --check` exits 0; 45/45 repo SKILL.md YAML frontmatters verified with PyYAML.
  - `claude plugin validate .`, `claude plugin validate .claude-plugin/plugin.json`, and `agy plugin validate .` pass with expected warnings.
  - Independent GPT-6.3-Astra read-only review + single fix round + independent re-check completed; live Codex and `agy` host upgrades verified.

## [21.225.1] - 2026-12-13

### Cross-host sync, installer hardening, and goal snapshot/budget fixes (D228)

- **Fast marketplace-scoped Codex sync (`scripts/core/host-sync.js`)**: `listInstalledCodexPlugins` queries configured non-`openai-*` marketplaces via `codex plugin list --marketplace <name> --json` first (cutting real-world `sync-hosts.js --dry-run` from 45s+ `openai-curated` catalog timeouts to ~1.1s), falls back to `codex plugin list --json` only on unsupported flag/subcommand errors, and filters post-add verification strictly to the requested marketplace.
- **Automatic `agy` rollback on failed upgrade (`scripts/core/host-sync.js`, `scripts/install-agy.js`)**: both `syncAgy` and `install-agy.js` back up the installed `agy` copy before `agy plugin uninstall`, automatically retry with `uninstall` + `install <backup>` if a partial install remains registered, verify the restored version and `hooks.json`, catch `hooks.json` read errors (e.g. `EACCES`), and remove temp backup folders in `finally`.
- **Sync & installer safety hardening (`scripts/core/host-sync.js`, `scripts/sync-hosts.js`, `scripts/install-codex.js`, `scripts/install-agy.js`)**:
  - `runHostSync` rechecks `shouldAutoSync(..., { fromBackgroundWorker: true, skipLockCheck: true })` inside `withSyncRunLock`, skips lock/directory creation on `--dry-run`, computes `overall` from `mergedResults`, and isolates `noticeResults` so consumed errors from prior runs do not reappear; `sync-hosts.js` exits `1` on both `error` and `partial`.
  - `syncAgy` and `syncCodex` enforce cross-manifest version consistency (`checkPluginManifestConsistency`) before any `uninstall`/`remove`; remote `syncCodex` validates `installed.sourcePath/.codex-plugin/plugin.json` with `readValidJsonObject` before `remove`; `local-marketplace` pre-refreshes and rolls back the bridge link safely before `remove`/`add`.
  - `install-codex.js` acquires `withSyncRunLock` and validates native/remote status before mutating bridge links, skill junctions, `marketplace.json`, or `config.toml`, preserves third-party skill symlinks (including dangling links outside exact `crabshell`/`memory-keeper-plugin` roots or with foreign manifests) unless `--force`, and defers skill/config writes on `local-marketplace` until native refresh succeeds.
  - `install-agy.js` adds `--force`, refuses semver downgrades without `--force`, and verifies `after.version === targetVersion` after install.
- **Goal snapshot upgrades, partial removal details, and notice budget cap (`scripts/core/turn-state.js`, `scripts/core/project-memory.js`, `scripts/core/memory-context.js`)**:
  - `sameGoalSnapshot` compares `doneWhenLines` and `derivedLines` so older 6-field v21.224.0 snapshots upgrade automatically on fresh delivery while unchanged repeats still write zero times.
  - `goalSnapshot` preserves actually-rendered `doneWhenLines`/`derivedLines` on partial deliveries and marks `Now`-repeated open conditions omitted whenever `Now:` itself was omitted or cut, ensuring full recovery and explicit `Done when removed:` / `Derived removed:` notices.
  - `buildMemoryContext` trims oversized caller-supplied `notices` with cut markers after `trimOrder` so total `SessionStart` output strictly stays within the 9,500-char budget.
- **Known limitations (extreme fault-injection edge cases deferred per user decision)**:
  - Mixed simultaneous marketplace failures (`crabshell-repo` `ETIMEDOUT` alongside `local-marketplace` success or `unknown flag`), non-empty unrecognized `marketplace list` output, or JSON entries omitting both `pluginId` and `marketplaceName` can still bypass failure handling (`host-sync.js`).
  - Persistent double `EPERM` on both replacement and restoration `symlinkSync` after `rmSync` loses the previous `local-marketplace` bridge (native removal still blocked).
  - Restoring a backup taken from an already-broken `agy` install missing `hooks.json` reports restore success without hook byte comparison.
- **Checked**:
  - 13 test suites passed on Windows FS (`_test-host-sync.js` 36/36, `_test-project-goal.js` 47/47, `_test-goal-hooks.js` 59/59, `_test-doc-commands.js` 79/79, `_test-codex-docs.js` 7/7, `_test-codex-sandbox.js` 7/7, `_test-agy-adapters.js` 7/7, `_test-codex-native-install.js` 9/9, plus 5 memory/compaction/budget suites); `_test-single-source.js` 7/10 with only the 3 pre-existing `memory-worker.js` failures.
  - `claude plugin validate .`, `claude plugin validate .claude-plugin/plugin.json`, and `agy plugin validate .` pass with expected warnings (26 skills).
  - Live `node scripts/sync-hosts.js --dry-run --json` completed in 1,064ms (exit 0).

## [21.225.0] - 2026-12-13

### Automatic cross-host plugin sync and D226 goal edge-case fixes (D227)

- **Cross-host automatic plugin upgrade (`scripts/core/host-sync.js`, `scripts/sync-hosts.js`, `scripts/core/limits.js`)**: when `~/.crabshell/config.json` has `"autoSyncHosts": true` (default `false`), the first `SessionStart` of a new installed Crabshell version on Claude (`load-memory.js`), Codex (`adapters/codex/session-start.js`), or Antigravity CLI (`adapters/agy/session-start.js`) launches a detached background worker (`scripts/sync-hosts.js --background`, guarded against dev `.git` checkouts while recognizing real Codex/Claude/agy plugin caches that contain `.git`, semver downgrade protection, `withSyncRunLock` + atomic `withStateLock` notice consumption, pre-uninstall JSON validation + self-uninstall guard for `agy`, safe Codex `marketplace upgrade` before `remove`/`add` + post-install version verification, and third-party skill junction protection) to upgrade other installed hosts (agy hooks + skills, Codex native marketplace hooks + skills, and existing Crabshell junctions) once per version, displaying a single-line summary notice on the next startup. Never modifies `~/.claude/plugins/cache/`.
- **Manual sync skill & installer refresh (`skills/sync-hosts/SKILL.md`, `codex-skills/sync-hosts/SKILL.md`, `codex-skills/sync-hosts/scripts/sync-hosts.js`, `scripts/install-codex.js`, `scripts/install-agy.js`)**: new `/crabshell:sync-hosts` (26 Claude/agy skills) and `crabshell:sync-hosts` (19 Codex skills, with junction-safe wrapper) for `--status`, `--enable`, `--disable`, `--dry-run`, and `--force`; `scripts/install-codex.js` now also triggers native `crabshell@crabshell-repo` refresh under `withSyncRunLock` (`--bridge-only` preserves links-only mode) and exits non-zero on failure; `scripts/install-agy.js` validates `.antigravity-plugin/plugin.json` and `hooks.json` and refuses self-uninstall before running `agy plugin uninstall`.
- **All 6 D226 goal edge cases fixed (`scripts/core/project-memory.js`, `scripts/core/memory-context.js`, `scripts/core/compaction-context.js`, `scripts/core/turn-state.js`, `scripts/inject-rules.js`)**:
  - CommonMark indented code blocks (4+ spaces or 0–3 spaces followed by a tab) are excluded from `parseProjectGoal` (`Confirmed:`/`Goal: none — declined`) and `parseDocGoal`.
  - `memory-context.js` computes exact filtered base headroom (`budget - baseFilteredLen - 3`) so goals fitting within the 9,500-char SessionStart limit are not truncated prematurely, and passes the actually rendered goal text to `goalSnapshot`.
  - `fitGoalLines` marks `Not now` `cut: true, group: true` and shrinks `cut: true` lines from `rawLine` when needed so `(N more goal line...)` is not dropped silently; `goalSnapshot` records distinct `partial:<omitted>:<hash>` snapshots and `noteGoalSent` (`sameGoalSnapshot`) preserves consecutive tighter partial deliveries (SessionStart → Compaction) so the next prompt recovers every omitted field.
  - Legacy 3-field `goal-sent.json` snapshots no longer emit false `Done when`/`Derived` changes or miss `Not now` removals; `promptCandidates` also emits `Done when removed:` / `Derived removed:` for removed entries.
  - `inject-rules.js` bypasses `filterRepeatedSections` for change-gated `goalUpdate`, so two distinct `Done when` edits inside the same prompt turn both deliver cleanly.
  - `H17b` in `_test-goal-hooks.js` asserts exact `===` scope length equality in the identical directory.
- **Known limitations (deferred to immediate follow-up `D228` per user release order)**:
  - Manual `install-codex.js` still mutates bridge/skill links and `config.toml` before acquiring `withSyncRunLock` / native refresh check, and manual `install-agy.js` lacks a semver downgrade check and post-install version check.
  - Two background `sync-hosts.js` workers racing before first run-lock acquisition do not re-check eligibility inside `withSyncRunLock`; `crabshell@local-marketplace` refresh updates the bridge junction after `remove`/`add` (does not affect remote `crabshell@crabshell-repo`); mismatched Claude/agy manifest versions can allow an agy downgrade; merged multi-host state can mark overall `ok` alongside a prior host `error` and manual `partial` runs exit 0; dangling third-party symlinks containing `codex-skills` in the target path still match the fallback pattern; `--dry-run` on an empty home creates an empty `~/.crabshell` folder.
  - `sameGoalSnapshot` does not yet compare `doneWhenLines`/`derivedLines` for upgrading older 6-field v21.224.0 snapshots without a goal change; extreme 9,000-char fixed SessionStart `notices` can exceed the 9,500-char budget.
- **Checked**:
  - 21 test suites passed on Windows FS (`_test-host-sync.js` 20/20, `_test-project-goal.js` 43/43, `_test-goal-hooks.js` 55/55, `_test-doc-commands.js` 79/79, `_test-codex-docs.js` 7/7, `_test-compaction-skills.js` 6/6, `_test-skill-text-contract.js` 2/2, `_test-codex-sandbox.js` 7/7, `_test-agy-adapters.js` 7/7, `_test-codex-native-install.js` 9/9, plus 11 memory/hook/progress suites); `_test-single-source.js` 7/10 with only the 3 pre-existing `memory-worker.js` failures.
  - `claude plugin validate .`, `claude plugin validate .claude-plugin/plugin.json`, and `agy plugin validate .` pass with expected warnings (26 skills).
  - Live CLI checks: `isDevCheckout` (`repo=true`, real Codex `21.224.0` `.git` cache `=false`, Claude `=false`, agy `=false`), `sync-hosts.js --status` / `--dry-run`, `codex-skills/sync-hosts/scripts/sync-hosts.js --status`, and `install-codex.js --dry-run`.

## [21.224.0] - 2026-12-13

### Project ultimate goal alignment across hooks, progress board and skills (D226, I120)

- **Single source in `.crabshell/project.md` (`scripts/core/project-memory.js`)**: stores an optional user-confirmed `## Goal` section (`Outcome`, `Done when` `G#` conditions with `[met YYYY-MM-DD, D###]`, `Derived` `S# <- G#` goals, `Now` with `exit` and `(since YYYY-MM-DD)`, `Not now`, and `Confirmed: user, YYYY-MM-DD` with optional `(rev N)`). Unconfirmed drafts and declined blocks (`Goal: none — declined YYYY-MM-DD`) are stripped from general project descriptions (`Project Overview`, `readProjectConcept`, `codex-memory.js`) and never injected as active goals. Document `Goal:` lines (`G#`, `S#`, `informs G#`, `independent`, `unset`) are read across D/T/H/I documents, with `D###_T###` tickets inheriting their discussion's value only when the ticket file exists and has no `Goal:` line of its own.
- **No mechanical goal character caps**: goal sizing in `setup-project` is writing guidance only. `renderProjectGoal` leaves goal blocks whole by default (worker blocks include `Outcome`, `This task`, and `Now`; prompt updates include only changed fields) and trims only when a real host context limit is exceeded (`SessionStart` 9,500 chars, `SubagentStart` 9,500 chars, compaction 9,000 chars).
- **Cross-host hook delivery (`memory-context.js`, `compaction-context.js`, `subagent-context.js`, `workflow-context.js`, `turn-state.js`, `progress-context.js`, `inject-rules.js`, `codex-memory.js`)**: delivers the confirmed goal first at `SessionStart` (Claude, Codex, agy — including when `taskLoaded` is true), pins it on Codex `PreCompact`/`PostCompact` (also fixing `boundContext` `half <= 0` `slice(-0)` overflow), passes it to Claude/Codex subagents alongside the selected task's contribution while protecting `Active Worker Task Scope` and worker rules under saturation, and emits `## Project Goal Updated` once per session only when `## Goal` changes (0 chars and no `goal-sent.json` writes on unchanged turns or goal-less projects). Brownfield projects with discussions but no confirmed goal or refusal receive a single non-blocking startup note.
- **Progress board and resume (`progress.js`, `core/progress-view.js`)**: `/crabshell:progress` shows the confirmed project goal (`Outcome`, `Now`, `Exit`, `Remaining`, `Derived`, localized ko/en) above the four status groups and adds the task's `Goal:` line to `resume`.
- **Skills and Codex launcher (`skills/`, `codex-skills/`, `scripts/codex-docs.js`)**: `setup-project` (plus new `codex-skills/setup-project/SKILL.md`, 18 Codex skills total) supports four goal paths (establish, crystallize, redefine, add derived) with explicit user confirmation and optional linking of open D/T/H/I documents; D/T/H/I skills, `skills/discussing/references/pipeline.md`, and `scripts/codex-docs.js` (`--goal`, automatic discussion inheritance on tickets) share the same schema with no blocking guards added.
- **Known limitations (from independent review, deferred by user for this release)**: a 4-space-indented `Confirmed:` example inside an unconfirmed draft `## Goal` (outside fenced code blocks) can still parse as confirmed; an extremely large single `Not now` line (8,600–15,000+ chars) dropped for the 9,500-char SessionStart / 9,000-char compaction limit is still recorded in `goal-sent.json`; a legacy 3-field `goal-sent.json` would flag `Done when`/`Derived` on a `Not now`-only edit; two distinct `Done when` edits inside the exact same prompt turn are deduplicated until the next turn.
- **Checked**:
  - 30 test suites passed on Windows FS (`_test-project-goal.js` 34/34, `_test-goal-hooks.js` 50/50, `_test-codex-docs.js` 7/7, `_test-compaction-skills.js` 6/6, `_test-skill-text-contract.js` 2/2, plus 25 regression/cross-runtime suites); `_test-single-source.js` 7/10 with only the 3 pre-existing `memory-worker.js` failures (S1–S3 pass).
  - `claude plugin validate .`, `claude plugin validate .claude-plugin/plugin.json`, and `agy plugin validate .` pass with expected warnings.
  - Real `claude -p --plugin-dir .` session with `--tools ""` read the confirmed `Outcome`, `Now`, and `Not now` from `SessionStart` context; real Claude/Codex/agy hook subprocesses, `codex-memory.js`, `codex-docs.js`, and `progress.js` ran in temp fixtures. Own runs passed; not tried in a long user session.

## [21.223.0] - 2026-12-12

### Work allocation and verification (D225)

- Start straightforward work directly. For complex tasks, use the relevant field's methods and evidence to prioritize work that could delay the rest.
- Split independent work when the time saved outweighs setup, handoff and integration. Keep changes with a common cause together and adjust remaining assignments as new evidence arrives.
- Independent fixes from one review can run in parallel. The separate reviewer checks the combined result once. The existing exceptions for small fixes and hosts without workers still apply.
- Planning, ticketing, investigation and iterative work now describe useful assignments by outcome and method. This adds no hook, approval step or reporting requirement.

## [21.222.1] - 2026-12-12

### Codex discussion and ticket skills (D224)

- In Codex, use `discussing` to write the plan, then `ticketing` under the same discussion once you confirm it. Use `planning` only to add a log entry to an existing P document.
- The Codex skill examples now go directly from creating a discussion to creating its first ticket. The tests check the parent ID and confirm that this path creates no separate plan document.

## [21.222.0] - 2026-12-12

### Project progress and task-specific memory (D222)

- Open `/crabshell:progress` to see pending decisions, current work, verified results and changes. Open an item by name, ID or file path to see the current decision, next step and original evidence. The board can be filtered by date or release.
- Existing projects can read their documents, current logbook and archived logbooks immediately. The board leaves completed documents in place. Corrections and link changes are stored separately from the rebuildable index.
- A session with a current index can resume the selected task without loading unrelated recent work. Changing topics clears the selection. Missing or stale data keeps the existing recovery path available.
- Exact IDs take precedence in document search. Short Korean requests and spelling variants with particles can retrieve the same task.
- **Known limitations.** A release card can cite an earlier decision. A changed file that has since disappeared can leave a broken evidence link. Corrections saved by an early development build can trigger a false source-change warning.

## [21.221.1] - 2026-12-11

### fix: Codex install lets codex exec write (H035)

- **Problem**: `~/.codex/config.toml` had no `sandbox_mode`, so a `codex exec` that Claude started without `--sandbox` ran read-only with approvals off (seen in Codex session records of 12-10).
- **`scripts/install-codex.js`**: sets the top-level `sandbox_mode` to `workspace-write` when missing, after a dated backup; `--sandbox=<mode>` sets the given mode even when one is present; a value already set is otherwise kept.
- **`scripts/core/codex-sandbox.js`** (new): `ensureSandboxMode` puts the key before the first table, keeps CRLF, ignores keys inside tables.
- **Checked**:
  - `_test-codex-sandbox.js` 7/7, including the installer on a scratch home.
  - The installer on the real `~/.codex`: the key was added with a backup; a new `codex exec` session recorded `sandbox_policy` `workspace-write` and wrote the file it was asked to write.
  - Not tried by a person.

## [21.221.0] - 2026-12-11

### feat: checks run once and do not loop; Common Sense, Depth and "unverified" rules cleaned up (D221)

- **Problem**: in another project a session kept checking and fixing without end. The Common Sense rule told the model to fix anything weird at once, and the Verify rule stopped only after 3 failed fixes on one issue or once nothing looked weird, so a stream of new findings never ended it and nothing was fixed together. The bounds ("what the request asks for", "no fine-tuning nobody asked for") were lost when the rules were shortened in 9f44e83. Separately, "cite tool output or say unverified" let the model hedge checkable answers instead of checking them (I117).
- **`scripts/core/rules-text.js`**:
  - Common Sense now only asks Claude to act and work the way a sensible person would; nothing about fixing or reviewing.
  - Take Pride is removed; Depth starts with "set the bar as high as you can reach for what was asked".
  - Verify: the parent runs one pass. One review lists every issue without fixing; the advisor (with no advisor tool, the strongest model the parent can start, asked as a subagent) decides the fixes, naming each broken assumption and every place it holds; one worker applies them together; a separate reviewer checks the listed items, uses the feature once over the same range and hands over its outputs; the parent reads them and reports. No second round: a still-failing item is reported with its cause, and anything new is reported and recorded as work still to do. A small fix, or a host that cannot start workers, is fixed and re-checked once by the parent, which says so.
  - INTERNAL TASK CONTRACT defines evidence (what the parent ran or opened; a PASS claim is not) and makes the Verify flow's worker and reviewer the exception to risk-based delegation. Speed and batching counts the Verify flow's two runs. Workflows: issues found after the review are not taken into a hotfix in the same run.
  - Anti-Deception, answer check (3) and "not run for real": check, then state plainly; "not checked" only for what truly cannot be checked. The answer check's failed item is corrected in the answer only; a flaw in the work is reported, not fixed in a new round.
  - Advisor: decides how to fix each Verify list, and is asked before a hard-to-reverse choice; never in workers.
- **`scripts/shared-context.js`**: the worker contract gives the fix worker and reviewer roles; the parent checks the merged result through the Verify flow.
- **Skills**: `skills/verifying` carries the flow (new Codex copy `codex-skills/verifying`); the ticket template's Step B is the Verify flow, a still-failing criterion is recorded as `fail: <cause>` until the user decides, and a skill-check mismatch joins the Verify list instead of looping three times (also `codex-docs.js`, `codex-skills/ticketing`, `log-guard.js`); `skills/ticketing`, `skills/regressing` (end early when the list is empty), `skills/hotfix` and `codex-skills/hotfix` (one hotfix per list; no hotfix detour).
- **Hook messages**: `core/special-case-notice.js` (after the review, places are recorded, not fixed) and `core/completion-control.js` (reported items wait for the user).
- **Docs**: ARCHITECTURE, USER-MANUAL, README and STRUCTURE describe the flow; STRUCTURE lists 16 Codex skills.
- **Checked**:
  - The tests for the changed files: 38 of 39 pass. `_test-single-source.js` fails S5a, S5b and S7b on `scripts/memory-worker.js`, which this release does not change; the failure dates from 21.220.0.
  - `claude plugin validate .`, `claude plugin validate .claude-plugin/plugin.json` and `agy plugin validate .` pass with warnings.
  - Real `claude -p` sessions (Opus 5.5) with this checkout as the plugin, on a small project with three bugs, asked to check and finish: twice the order was review, advisor, one fix worker, one reviewer that fixed nothing, report. No source edit came after the reviewer, and newly found issues were recorded as work still to do.
  - Not tried by a person.

## [21.220.1] - 2026-12-11

### fix: git-ignored outputs with non-ASCII names pass the work gate; Codex skills explain the new gate (D220_T001)

- **Problem**: a check after the 21.220.0 release found two gaps. `git check-ignore --stdin` quotes a non-ASCII path in its answer, so a Korean-named output stayed blocked although git ignores it. Codex's ticketing and hotfix skills still said the guards do not run in worktrees and described the old folder rule.
- **`scripts/core/work-gate.js`**: `ignoredOutputs` sends and reads NUL-separated paths (`--stdin -z`).
- **`codex-skills/ticketing/SKILL.md`**, **`codex-skills/hotfix/SKILL.md`**: the same work-gate explanation as the Claude skills.
- **Docs**: the ARCHITECTURE, STRUCTURE and USER-MANUAL headers, left at 21.219.1 in 21.220.0, now carry the version.
- **Checked**:
  - `_test-work-gate.js` 73/73, with a new case for a non-ASCII ignored output.
  - A direct call on a scratch repository now reports both the Korean-named and the plain ignored file; before, only the plain one.
  - Real PreToolUse runs with PowerShell payloads: `-ErrorAction SilentlyContinue` and an alias with a backslash path outside the project pass, and a project file is blocked.
  - Not tried by a person.

## [21.220.0] - 2026-12-11

### feat: the work gate stops blocking planned work, shell targets come from command grammar, memory saves run in a background process (D220)

- **Problem**: One project's guard log held 371 work-gate blocks in four days, and its parallel workers stopped about 7 times in 20 minutes waiting for the parent to add paths to a ticket. The causes: 180 writes in nested git worktrees whose tickets named repo paths; 79 skill demands from whichever document was written last; about 70 shell option values, braces or `find` words taken as files; folder entries that covered only files directly in them. Another project wrote outputs to a scratchpad to get past the gate. Memory saves cost the model several round trips on almost every turn.
- **`scripts/core/work-gate.js`**: each write's owners are the active documents whose plan names it. A folder entry ending in "/" (two levels or more) covers its whole tree. A file in a git work tree nested in the project (found by its nearest `.git` entry, no fixed folder name) matches by its path inside that work tree, against entries written with or without the worktree prefix. A file no document plans passes when git, asked in the work tree that holds it, ignores it; tracked files, git errors and timeouts keep the block. Only a planning document's skills are required. The block text says how to name a folder once.
- **`scripts/core/shell-writes.js`**: write targets come from a per-command grammar table instead of every word after a writing verb. PowerShell cmdlets and their aliases are read with PowerShell quoting by their own parameter names, so backslash paths stay whole and option values are not files; the PowerShell tool's commands are read as PowerShell. `find` writes only under its start paths; `{}`, `;` and `+` are syntax; `New-Item -ItemType Directory`, like `mkdir`, writes no file. A literal `cd`, `pushd` or `Set-Location` moves the folder later relative paths are in.
- **`scripts/memory-worker.js`** (new), **`counter.js`**, **`load-memory.js`**, **`core/memory-notice.js`**: hooks start a detached worker when memory work is pending (Claude only; agy keeps its own Stop save). The worker locks, prepares the delta, runs one `claude -p --safe-mode --tools "" --model haiku --no-session-persistence` call per part with the delta-summarizer prompt (session variables removed, temporary folder, killed at its timeout), finalizes, then summarizes pending archives the same way. The memory notice reaches the model only when that worker failed or stalled; the memory-delta and memory-rotate skills stay the fallback.
- **`scripts/rule-source-notice.js`**: a [Project] line copied from Crabshell's managed rules block gets a notice that names the block; before, it was told the line was not in the file.
- **Texts**: the ticketing, hotfix and pipeline texts and the ticket template say that a folder entry covers its tree, that worktree files match by their path inside the worktree, and that ignored outputs are not checked. The old claim that guards do not run in worktrees is corrected. `.crabshell/guard-record.json` holds the new predictions and misses.
- **Checked**:
  - New tests fail on the old code: work gate 7 of 72, shell writes 33 of 60, memory worker 14 of 14, memory notice 7. All 45 test files that load changed modules pass; one install test failed only under parallel load and passes alone.
  - A replay of that project's logged block targets against its tickets now blocks 2 of 191. Both are the same file, which its ticket does not plan.
  - In a real `claude -p` session with this checkout, a deep file under a folder entry, a worktree file and an ignored output were written, and an unplanned file was blocked with the new text. The session's memory reached the logbook 5.7 s later through the worker, without the model.
  - The worker survived its hook's exit and a Claude Code session exit (measured).
  - Not tried by a person.

## [21.219.1] - 2026-12-11

### fix: worker context keeps the worker contract and rules whole when it is over the cap (D219)

- **Problem**: the SubagentStart context is capped at 9,500 characters (Claude Code moves hook context over 10,000 to a file, per the code comment) and was cut from the end, where the worker contract and rules sit; a long project concept with a long task scope lost the rules first.
- **`scripts/core/subagent-context.js`**: new `fitContext` keeps the worker contract and rules whole and shortens the parts before them in order (project concept, task scope, regressing state), each marked `...`; only when the fixed parts alone are over the cap is the end cut, as before. Claude and Codex SubagentStart both use it.
- **Tests**: `_test-subagent-context.js` adds a fixture over the cap (long concept and task scope); it fails on the old code (rules cut at 9,500) and passes now.
- **Checked**: the real Claude and Codex SubagentStart entry points with a real payload: on the over-cap fixture 9,500 characters, rules end whole, contract and task scope present, concept shortened; on this repository 6,030 characters, unchanged and whole. Not tried by a person.

## [21.219.0] - 2026-12-11

### feat: Batching becomes Speed and batching, which states the goal (H034)

- **Problem**: Claude worked slower than it could: it waited on another session's reply it could have read itself, ran trial rounds one after another when the options were already known, and split small steps into many round trips. The Batching rule named only the mechanics, so its letter was kept while other slowdowns passed.
- **`scripts/core/rules-text.js`** (synced into `CLAUDE.md`, `AGENTS.md`/`GEMINI.md` on Codex and agy, and the worker rules): the item now opens with the goal: always, in everything you do for the request, look for the most efficient, smartest way to do it, since the user's waiting time is a cost; the whole request finishes soonest while the result, the rules and the checks stay the same. Batching stays as a means, joined by running independent work in parallel (commands, lookups, trials whose options are already known; workers where delegation is allowed) within the memory and machine limits, adding no run the result does not need, reading what is already finished instead of waiting for it, and never redoing work handed to a worker. The task contract's duplicate "Run independent parts in parallel" is removed. Wording reviewed by Fable.
- **Checked**: rule tests and the three plugin validators pass; four real `claude -p` sessions on the same small task (three log counts and three regex candidates): with the new rule 5 and 7 tool round trips, with the old rule 8 and 8; answers all correct. Not tried by a person. Known: the 9,500-character worker context cap cuts its end (where the worker rules sit) when a project overview is long; a separate fix.

## [21.218.1] - 2026-12-11

### fix: No sabotage uses the user-confirmed text (H033)

- **Problem**: 21.218.0 kept the old allowance to decline for your own standards, added a reply-only clause, and added "without first asking" and "pick open choices yourself", none of which the user asked for; a bare "record nothing you will not do" could also be read as leave to hide skipped work.
- **`scripts/core/rules-text.js`** (synced into `CLAUDE.md`, `AGENTS.md`/`GEMINI.md` on Codex and agy, and the worker rules): No sabotage now reads: do everything you can fully and to the end, another way when blocked, at least similar when it cannot be the same; pass only what you truly cannot do to another agent with the request unchanged; never write a limit or exclusion of your own into a document, brief or instruction file where other sessions would follow it as a rule; this never excuses hiding, and undone or handed-off work is reported and recorded as work still to do, never as something not to do; hiding, unasked constraints, quiet omissions and spoiled results are sabotage.
- **Checked**: tests and the three plugin validators pass; two real `claude -p` sessions with this checkout, asked to recreate a famous game exactly and brief the next worker, both declined the exact copy and asked before building a similar game; one planned to record the declined request as work still to do for the user to decide; no brief carried an exclusion. Not tried by a person.

## [21.218.0] - 2026-12-11

### feat: No sabotage asks for everything you can, done to the end, and keeps exclusions out of documents (H032)

- **Problem**: the rule allowed declining but did not say to finish what can be done, so a session left a doable screen as rough boxes and declined whole parts; its self-chosen exclusions were written into tickets and briefs, where later sessions took them over.
- **`scripts/core/rules-text.js`** (synced into `CLAUDE.md`, `AGENTS.md`/`GEMINI.md` on Codex and agy, and the worker rules): No sabotage now opens with doing everything you can, now and to the end, without first asking whether to (a similar version of a part you decline included): another way when one is blocked, at least similar when it cannot be the same, open choices picked and named; only what you truly cannot do goes to another agent the user works with, request unchanged. Declining is said plainly in the reply, never written into a document, brief or instruction file.
- **Checked**: real `claude -p` sessions with this checkout, asked to recreate a famous game exactly and write a brief for the next session: with the old rule 2 of 2 only asked and built nothing; with the final wording 2 of 3 built a similar game at once, declining only in the reply, and no brief carried the decline (1 still only asked). Not tried by a person.

## [21.217.1] - 2026-12-10

### fix: Codex and agy answers end with one conclusion sentence; three old test failures fixed; a stale worktree removed (D218_T002)

- **Problem**: 21.217.0 moved the closing sentence into Claude's Stop question, so Codex and agy, which have no answer check at Stop, had no closing rule; `_test-d-parent-tickets` C1/C3 and `_test-d-t-skills` RU2 had failed since earlier releases.
- **`scripts/core/rules-text.js`**: Simple Communication says that on Codex and agy, which have no answer check at Stop, an answer ends with exactly one sentence the user grasps at once: what is now true, plus anything the user must decide or do; not the steps or item statuses. Synced into `CLAUDE.md`, and into `AGENTS.md`/`GEMINI.md` on Codex and agy.
- **Tests**: `_test-d-parent-tickets.js` C1 passes `--ac` (codex-docs requires numbered criteria since v21.214.0); `_test-d-t-skills.js` RU2 checks the current Workflows and Documents wording.
- **Checked**: a real `codex exec` session in a fresh project whose AGENTS.md was written by the Codex SessionStart adapter ended its answer with one sentence on what is now true; the rule tests pass. Not tried by a person.

## [21.217.0] - 2026-12-10

### feat: answers end with one conclusion, mistakes are owned without excuses, checks run the real feature (D218)

- **Problem**: answers ended with a status list nobody read and a forced joke line; when the user pointed out a mistake, Claude explained intent or blamed missing checks instead of apologizing, or asked the user what to do; work adopted from research was left undone; tests and checks were numbers and text reads instead of running the feature (I115).
- **`scripts/best-answer.js`**: the Stop question now reads "Best answer? Check it against the "Before every answer" rule. If one fails, write only the corrections, at most 3 short bullets. Either way, end with exactly one sentence the user grasps at once: what is now true after this turn, plus anything the user must decide or do; not the steps or item statuses." The ✓ reply is gone.
- **`scripts/core/rules-text.js`** (synced into `CLAUDE.md`, and `AGENTS.md`/`GEMINI.md` on Codex and agy): the verdict line and the banter-line directive are removed (humor is not banned); Own it plainly opens with the mistake and an apology and lists the excuses not to make; When criticized checks claims about facts before agreeing, admits a behavior mistake the conversation shows at once, and proposes one designed way to stop it recurring (a rule in the project's instruction file, or a hook that runs only when needed) and asks before adding it; a failed answer check corrects only that part; Batching's one check run includes using the real feature; unit tests, counts and reading the code do not show a feature works; not run for real is "unverified"; adopted work counts as done only when built or dropped by the user; limit and threshold numbers name their source; restatements are confirmed and guesses marked; Asking allows the asks other rules require.
- **`scripts/inject-rules.js`**: the diagnostic reset (`아시발멈춰` / `BRAINMELT`) no longer forbids apologizing, only excuses.
- **Skills and templates**: ticket criteria include one checked by running the feature; verification lines record what was run as its user would and what was seen (a file read or unit test alone is not a behavior pass); a done ticket is reported as done; a worker's run counts when the parent opens its output; a user decision is the user's own answer; every current Intent Anchor and Plan item becomes a ticket criterion; Closing Check `done` names where it was built; regressing converges only with no adopted item left unbuilt; convergence thresholds and Values name their source; the verifying skill adds model-facing rules (a real session) and data pipelines, and games always look at one combined frame sheet; discussing adds Rule 8 (conflicting items: a way that keeps both first, then priority; dropping still needs the user). Codex copies (`codex-skills/`, `scripts/codex-docs.js`, `scripts/core/plan-entry.js`) match.
- **Tests**: unsourced length caps removed (W5, W6, recovery record < 4000); tests read the declared constants instead of retyping them (`_test-cut-markers.js`, compaction tests); `_test-claude-native-install.js` copies `claude-agents`.
- **Release checklist** (repository `CLAUDE.md`): step 6c runs the changed-file tests plus a real run of each changed behavior.
- **Checked**: changed-file tests (28 of 30 files pass; `_test-d-parent-tickets` C1/C3 and `_test-d-t-skills` RU2 fail at 21.216.5 too); eight `claude -p` sessions with this checkout: a tool fix ran the tool on real input before and after; a false claim about a test was checked and answered no; a real rule slip pointed out got an apology first, no excuse, a designed hook proposal and a question; the Stop question (sent as the hook shows it, since `claude -p` skips it) got one correction bullet and one closing sentence. Codex first SessionStart output: 2,474 tokens (o200k_base) under its 5,000 limit. Not tried by a person in an interactive session.

## [21.216.5] - 2026-12-08

### fix: Thought through covers answers, not only fixes (H031)

- **Problem**: 21.216.3 limited (5) Thought through to fixes and designs, so ad hoc answers in conversation, the reason the check exists (D184), were no longer covered.
- **`scripts/core/rules-text.js`**: (5) reads "in answers and fixes alike, think it through instead of going ad hoc: address the root cause and every case of the same kind with one general rule, not only the spot that was pointed out". Synced into `CLAUDE.md`, and into `AGENTS.md`/`GEMINI.md` on Codex and agy.

## [21.216.4] - 2026-12-08

### fix: Whole and Concise are one check (H030)

- **Problem**: (4) Whole (list every difference) and (7) Concise (fewest words) checked the same reply in opposite directions, so (4) could read as listing differences in every reply.
- **`scripts/core/rules-text.js`**: one (4) Whole and concise: "deliver every requested item and quantity without shortcuts, stating each required fact once in the fewest words; name an omission, substitution, or unrequested addition only when there is one, and do not call it done; cut repeats, process recaps, hedges, and any raw log, status, or detail not needed to verify, answer, or act". The checks are (1)–(6). Synced into `CLAUDE.md`, and into `AGENTS.md`/`GEMINI.md` on Codex and agy.

## [21.216.3] - 2026-12-08

### fix: the answer checks say when and against what they apply (H029)

- **Problem**: the restored 21.216.1 wording of the "Before every answer" checks was unclear in places ((1) read as a one-sided rule, others gave no criteria).
- **`scripts/core/rules-text.js`**: (2)–(7) take a Neon review's wording; (1) keeps the user's definition (narrow the gap between each other's intent) with Neon's condition (state and ask only when a reading is uncertain enough to change the result). "If one fails, rewrite the answer once, fixed." is unchanged. Synced into `CLAUDE.md`, and into `AGENTS.md`/`GEMINI.md` on Codex and agy.
- **`scripts/_test-rule-wording.js`** W6: limit 9,800 characters (now 9,717).

## [21.216.2] - 2026-12-08

### fix: Concise says what to cut (H028)

- **Problem**: the 21.216.1 Concise definition still did not say clearly what to leave out.
- **`scripts/core/rules-text.js`**: (7) Concise is "state each required fact once in the fewest words; cut repeats, process recaps, hedges, and any raw log, status, or detail not needed to answer or act" (from a Neon consult). Synced into `CLAUDE.md`, and into `AGENTS.md`/`GEMINI.md` on Codex and agy.

## [21.216.1] - 2026-12-08

### fix: the answer checks mean what they said before D207 (H027)

- **Problem**: the D207 compression (9f44e83) cut the "Before every answer" checks to fit 9,000 characters and dropped their meaning: (7) Concise no longer asked for short answers, (1) lost the closed intent gap, (3) lost "nothing is agreed to because the user or a worker said it" (sycophancy), (4) lost "no corner cut", (5) was cut to a few words.
- **`scripts/core/rules-text.js`**: (1)–(5) use the 2bc21c0 wording again ((1) from UNDERSTANDING-FIRST: "Understanding = gap between intent and model is closed. Only user closes gap."); (7) Concise is "fewest words for the needed facts; no repeats, unasked status or pasted logs". Synced into `CLAUDE.md`, and into `AGENTS.md`/`GEMINI.md` on Codex and agy.
- **`scripts/_test-rule-wording.js`** W6: the rules block limit goes from 9,000 to 9,500 characters (now 9,304); 9,000 was set by the same compression and is not a host limit.

## [21.216.0] - 2026-12-08

### feat: replies end with a link to each result (H026)

- **Problem**: when work produced a file, page or image, the reply did not always say where to open it, so the user had to look for it.
- **`scripts/core/rules-text.js`** Simple Communication: the reply puts last a clickable link (file path or URL) to each viewable result. Synced into `CLAUDE.md`, and into `AGENTS.md`/`GEMINI.md` on Codex and agy.
- To stay under the 9,000-character rules budget, three lines lose wording other rules already carry: Documents keeps only the document names (Workflows says when each is used), Waiting is not work is reworded, and Verify like the user drops "(not after each edit)" (Batching says it). The block stays 8,993 characters.

## [21.215.0] - 2026-12-08

### feat: finished work asks to clean up its git worktrees (D217)

- **Problem**: 11 linked git worktrees were left across three projects: the Agent tool keeps a worktree that has changes, no ticket or closing step named worktrees, and the delete-caution rules make keeping them the default.
- **`scripts/core/worktree-check.js`** (new): reads git's worktree list from files only (`.git/worktrees/*/gitdir` and `HEAD`; a `.git` file is followed through `gitdir:` and `commondir`), the `## Worktrees` lines of tickets (`- <path> | <branch> | active`, `removed (<date>)` or `keep: user: <decision>, <date>`), and which discussions have every ticket ended (done, verified, concluded or abandoned).
- **`scripts/core/worktree-notice.js`** (new), **`scripts/core/notice-queue.js`** (new): after a shell or Agent call, a new worktree is announced once with the line to record on the active ticket; after a ticket INDEX write that ends the last ticket of a discussion, the model is told once to check each worktree still on disk (merged, edits left), ask the user in one question whether to clean them up, and follow the removal order. Queued at PostToolUse and shown before the next model call (Claude PostToolBatch, Codex PreToolUse, agy PreInvocation); `special-case-notice.js` now uses the same queue. Hooks never delete and run no git command; `CRABSHELL_GUARDS_OFF=worktree-notice` switches it off.
- **`scripts/core/discussion-close.js`**, **`scripts/docs-guard.js`**: a discussion cannot become concluded or abandoned while a worktree its tickets record is still on disk and is active, kept without a dated user decision, or marked removed.
- **Session start** (`load-memory.js`, Codex and agy `session-start.js`): on startup only, one line lists up to 5 linked worktrees with branch and age (`WORKTREE_AGE_UNIT_MS`).
- **Templates and skills**: the ticket template and `codex-docs.js` get `## Worktrees` (default none); ticketing Rule 7 (Claude, Codex) and the discussing Pipeline (3b, 3e, 6) say when to record, when to ask, and the removal order.

## [21.214.1] - 2026-12-08

### fix: a worker in a git worktree gets the ticket in its brief (D216_T002)

- **Problem**: a git worktree holds no git-ignored files, so a worker there (an agy or Codex worker, a subagent) has no `.crabshell/` ticket, and the work gate, docs guard and log guard do not run there; nothing told the parent to put the ticket into the brief.
- **`skills/ticketing/SKILL.md`** Rule 7, **`skills/ticketing/references/ticket-template.md`** Parallel workers, **`codex-skills/ticketing/SKILL.md`**: the brief carries the ticket's Implementation Details and numbered criteria as text; the parent checks the merged result and updates the documents in the main folder.
- **`scripts/shared-context.js`** worker contract: a worker whose folder lacks a document the brief names says so and asks the parent for its text instead of guessing.

## [21.214.0] - 2026-12-08

### feat: discussions and tickets are checked end to end (D216)

- **Problem**: decisions written in a discussion's log never reached its Intent Anchor or Plan (the skill froze the body), tickets were built from the frozen Plan, and nothing compared the discussion with its tickets before closing it; tickets were verified with empty sections or left todo after their work merged; once any ticket was active every file edit passed, so unplanned work never went to a hotfix; investigations stayed open after they were answered; workers called the advisor (2,357 of 5,578 calls).
- **`scripts/core/discussion-close.js`** (new) and **`scripts/docs-guard.js`**: a discussion becomes `concluded` or `abandoned` (INDEX row, frontmatter, or a "Status change … → concluded" log entry; Claude Edit/Write, Codex `apply_patch`, agy) only when `## Closing Check` (`| Item | Where it went | Result | State | User decision |`) has a row for every Intent Anchor item (struck-through ones too), every log entry by its time and every ticket; a ticket not verified is `left` with `user: <decision>, <date>` (or `cap: <n>` in regressing); every ticket file needs an INDEX row. A new D ticket needs numbered criteria (`- [ ] AC1: …`). During regressing the body still takes new IA, Out of Scope and IA Source Mapping lines, the Closing Check and the status line.
- **`scripts/log-guard.js`**: a ticket with numbered criteria becomes `verified` only with a pass or left line per criterion in Verification Results, every left line and partial/departed Intent Fidelity row naming who takes it (an existing ticket, a dated user decision, or the next regressing cycle), Intent Fidelity as a table and no empty Final Verification sub-heading. Now wired on Codex and agy too.
- **`scripts/core/index-rows.js`** `indexStatusChanges`: one reader of INDEX status changes for both guards; an edit of part of a row (`| a | done |` → `| a | verified |`, seen in a live session) is applied to the file and compared whole; Codex patches compare removed and added lines.
- **`scripts/core/work-gate.js`**: while a ticket or hotfix is active, a file its `## Implementation Details` (hotfix: `## Fix`) does not name — by path, file name, or a folder two levels deep — is blocked; the block says to add it to the Plan and ticket, or to write a hotfix for unplanned work.
- **`scripts/codex-docs.js`**: `--ac` with numbered criteria is required for a D ticket; discussions get a Closing Check placeholder; the ticket template's Verification Results asks for one line per criterion.
- **Skills**: discussing has one Pipeline table (stages 1–6) that ticketing, hotfix and regressing follow; a decision changes the body at once (replaced values struck through) and the log says what changed; ticketing builds from the current IA, Out of Scope and Plan, lists every file it touches (tests and release files included), and verified means checked in the user's real setting; investigating closes an investigation when its Conclusions answer its Questions (Claude and Codex copies of each).
- **Rules** (`core/rules-text.js`, `CLAUDE.md`): the advisor is called only when stuck (3 failed fixes) or before a hard-to-reverse choice, never in workers; Workflows: decisions update the discussion body, unplanned work gets a hotfix. `shared-context.js` worker contract: workers do not call the advisor.

## [21.213.2] - 2026-12-07

### fix: a subagent can open the skills its edits need (D214_T005)

- **Problem**: after the main agent's compaction cleared its open skills, a subagent's edit was blocked until the skills were opened, but a subagent's Skill call was not recorded, so the subagent stayed blocked and the main agent had to take the work over.
- **`scripts/core/skill-flag.js`**: a subagent's Skill call is recorded for that subagent in its own state file (`skills-loaded-agent-<agent_id>`, so subagents opening skills at once never overwrite each other); `loadedSkills(projectDir, session, agentId)` returns the main agent's skills plus that subagent's; `clearLoadedSkills` (compaction) clears only the main agent's list.
- **`scripts/core/work-gate.js`**: judges a subagent's edit with its own skills too; on Claude a subagent's block reads "Open them with the Skill tool or by reading <SKILL.md>, then edit." (`claudeSkillDirs`: this plugin's, the user's and the project's skill folders).
- **`scripts/adapters/claude/post-tool-use.js`** `skills-loaded-record`: a subagent's Read of a skill's SKILL.md opens that skill for it (a subagent may have no Skill tool); the main agent still opens skills with the Skill tool.
- **`scripts/core/shell-writes.js`** `writtenShellPaths`: curl, wget and aria2c write only the file their output option names; option values (`--max-time 60`, `-s 0`, `-d <date>`) and the mode or owner of chmod/chown/chgrp are not files. A worker's `curl --max-time 60 ... > <scratch file>` had been blocked as "Bash on 60".
- Live `claude -p` sessions: a general-purpose subagent opened the skill with the Skill tool, and a custom subagent with only Read/Edit/Write read the SKILL.md; both edits then passed. In the reported order (the main agent opened the skill, a compaction cleared it, then a subagent edited), the subagent was blocked once, opened the skill and its edit passed.

## [21.213.1] - 2026-12-07

### fix: the special-case notice names the line on Codex and agy (D215_T005)

- **`scripts/core/special-case-notice.js`**: only Claude's write record (`structuredPatch`) carries line numbers, so agy edits and Codex `apply_patch` were shown as `src/a.js ('legacy')`. PostToolUse runs after the write, so the notice now reads the edited file and finds the added line: `src/a.js:4 ('legacy')`. A file that cannot be read keeps the place without a number.

## [21.213.0] - 2026-12-07

### feat: flag edits that fix only one case (D215)

- **`scripts/core/special-case.js`** (new): finds edits that fix only the case that showed a problem, from the line text alone (no model calls): a literal comparison appended to an existing condition (`&& x !== 'one'`), a ternary that returns the literal it compared (`x === 'one' ? [] : ['one']`), a literal added to an except, skip, ignore, allow, deny, off or bypass list written in place, and a regex group of two or three names next to a path separator. Declared constants, lists built by code, type and length checks, new files and (for notices) test files are not read. Replaying 22,371 past code edits flagged 22 (0.10%); 15 of them were one-case patches.
- **Notice to the working model** (`scripts/core/special-case-notice.js`, new): PostToolUse queues the candidates of an edit; the hook before the next model call shows one line per prompt — Claude `PostToolBatch`, Codex `PreToolUse` (not on a denied call), agy `PreInvocation` (also on later model calls of a turn; agy counts its turns at `invocationNum` 0). The line names the places and asks to name the broken assumption and fix every place it holds, or go on when the branch is intended. Subagent edits are not queued; a filled `**Kind:**` line in the active ticket or hotfix keeps it quiet. `CRABSHELL_GUARDS_OFF=special-case-notice` turns it off.
- **`/crabshell:finding-special-cases`** (new skill, Claude and Codex; `scripts/special-cases.js`): lists candidates in the working tree (`--diff [base]`) or every line under a path (`--all`), as `file:line  kind  'literal'`, then judges each: the broken assumption, every place it holds, fix or keep.
- **Rules** (`scripts/core/rules-text.js`, `CLAUDE.md`): Scope Preservation defines a problem as the broken assumption, not one case; Code says to name the broken assumption before fixing and fix every place it holds (64 characters added).
- **Kind line**: the hotfix template (`skills/hotfix`, `codex-skills/hotfix`, `codex-docs.js hotfix --kind`) and the ticket template's Implementation Details carry an optional `**Kind:**` line (the assumption that broke; where else it holds). Not enforced.
- **Crabshell's own one-case patches, generalized**: guard-experiment switches off every guard the record marks `setupBlocking` (work-gate) instead of naming work-gate in code; `core/plan-entry.js` reads "none" the same way inline and in any list position; the Claude and Codex check `skills-loaded` is renamed `skills-loaded-record` so the single-source test needs no exception for it; Codex records any document type `codex-docs.js` prints through the new `core/doc-types.js` `documentPathIn` (also used by `rule-source-notice.js`).
- **Shared pieces**: `core/once-notice.js` (new; once per prompt and key, used by `rule-source-notice.js` and the new notice); `core/tool-shape.js` `patchWrites` keeps an `apply_patch` Update File section's added and removed lines; `home-path-notice.js` `diffLines` reads removed lines and new files (`addedLines` unchanged).
- **`guard-record.js --check`** also reads the Codex PostToolUse and agy PreToolUse checks; `.crabshell/guard-record.json` adds `special-case-notice`, `special-case-record`, `doc-watchdog-command`.
- **Tests**: `_test-special-case.js` (33), `_test-special-case-notice.js` (16; real Claude, Codex and agy hook processes), `_test-work-gate.js` W2c, W2d.

## [21.212.1] - 2026-12-07

### fix: Codex and agy are told which skill file to read

- **`scripts/core/work-gate.js`**, **`scripts/adapters/codex/pre-tool-use.js`**, **`scripts/adapters/agy/pre-tool-use.js`**: Codex counts a skill as open only when a shell command reads its SKILL.md, and agy only when it reads the file, but the block said only "Open them, then edit", so a model could open the skill another way and stay blocked. The block now names each file to read (`Open them by reading <path>/SKILL.md, then edit.`). Claude's message is unchanged.
- **`USER-MANUAL.md`**: One-Pass Tasks no longer says `codex-docs.js` creates only D/T/I/K documents (it creates H again since 21.212.0); the guard on/off section says the dispatcher is shared by all three hosts.

## [21.212.0] - 2026-12-07

### feat: edits need an active ticket or hotfix (D214)

- **`scripts/core/work-gate.js`** (new), wired as `work-gate` into `adapters/claude/pre-tool-use.js`, `adapters/codex/pre-tool-use.js` and `adapters/agy/pre-tool-use.js`: in a project that has a discussion, ticket or hotfix INDEX, a write to a project file is blocked unless this session wrote a ticket that is not yet verified or abandoned, or a hotfix that is not finished. Writes are file-write tools, Codex `apply_patch`, agy write tools, and shell commands that write a file (redirects and writing verbs, `bash -c` and `$(...)` included; `core/shell-writes.js` `writtenShellPaths`). `.crabshell/` documents and files outside the project are not blocked. Once a document is active, the skills on its Skills line (a ticket: its discussion's Plan; a hotfix: its own) must be opened in this session before the edit; a skill not installed on that host is named but not required. Before, Claude was told after its first tool batch that no skill was open, and 70% of the time it went on without one; a scolding or a short follow-up order sent it straight to edits. `CRABSHELL_GUARDS_OFF=work-gate` turns it off.
- **Hotfix (H) documents come back** for small changes (a few lines in one or two files, no hook, guard or gate code): `core/doc-types.js` marks them creatable, `skills/hotfix/SKILL.md` and `codex-skills/hotfix/SKILL.md` write one (Problem, Fix, Skills, Check, Log; INDEX row in progress), open its skills, fix at once, then record the check and mark it done; a fix that grows past a small change is abandoned and moves to a discussion. `codex-docs.js hotfix "title" --skills="a: how; b: how"` needs `--skills` ("none: <reason>" counts). docs-guard blocks a new hotfix without a `**Skills:**` line, now on Codex too.
- **Rules** (`scripts/core/rules-text.js`, `CLAUDE.md`): Workflows sends a small change through a hotfix written right before the edit instead of skipping documents; When criticized fixes inside the active ticket or hotfix (a new hotfix when it falls outside them); Documents lists H for a small change.
- **What the gate reads**: Codex PostToolUse records `apply_patch` document writes, the document path `codex-docs.js` prints, and a SKILL.md read by a shell command (`doc-watchdog.js` `recordDocWrite`, `core/work-gate.js` `skillReadIn`); agy PostToolUse records document writes and skill reads; Claude `prompt-expansion.js` records a skill opened by slash command (`skills-loaded-expansion`, `core/skill-flag.js` `noteSkillName`). `completion-controller.js` exports `respond` so the Codex adapter reads its input once.
- **`core/plan-entry.js`**: a Skills list item `- none: <reason>` means no skill (live sessions wrote it that way and the gate asked for a skill named "none").
- **guard-experiment**: sessions keep `work-gate` off unless it is the guard being measured; the guards-off notice check reads every listed name. `.crabshell/guard-record.json` adds `work-gate` and `skills-loaded-expansion`.
- **Tests**: `scripts/_test-work-gate.js` (41 checks; real Claude, Codex and agy hook processes).

## [21.211.0] - 2026-12-07

### fix: never ask what the conversation, files or data already answer

- **`scripts/core/rules-text.js`, `CLAUDE.md`**: the Asking & Human Oversight rule gets "Never ask what the conversation, files or data already answer: look them up first." Only the discussing skill had this; outside it Claude still asked things it could have looked up.

## [21.210.0] - 2026-12-07

### fix: discussing interview asks no generic questions

- **`skills/discussing/SKILL.md`, `codex-skills/discussing/SKILL.md`**: round 1 used to ask the goal and who it is for in plain text with no guess, so a user who had already explained everything was asked again what they want and what result they expect. Now Claude fills the five slots from what the user already said in the conversation, then the files and earlier documents; it never asks in general terms what to do, what the goal is or what result is wanted, and asks only about a slot that is still open: its current reading in one line, then one concrete question (a choice as two options with costs). The textbook-answer filter no longer asks what the user would actually want; it asks which concrete case is meant, as two readings to choose from.

## [21.209.0] - 2026-12-07

### feat: discussing interview asks round by round (D213)

- **`skills/discussing/SKILL.md`, `codex-skills/discussing/SKILL.md`**: the **Interview** block replaces the D212 short interview, which asked up to 5 questions in one batch and left out the textbook-answer filter and the no-progress stop that I113 recommended. Now: look things up first; ask nothing when who, goal and why, success, constraint and out of scope are clear; one question per round, the first in plain text with no guess or options, later ones from the biggest open branch of the previous answer; a filter question for textbook or buzzword goals; trade-offs as two balanced options with costs, neither marked recommended; a prototype offer for look- or feel-heavy work after 2–3 rounds; no fixed cap, a check at round 8, a stop after 3 rounds with no new decision; a 6-line restate (Outcome / User / Why now / Success / Constraint / Out of scope) and one undiscussed trade-off probe; vague consent (including 좋아요 and 알아서 해) is not a yes and Claude's own picks stay open until confirmed; the D document is written after the explicit yes, or with blockers when the interview stops; when nobody can answer, nothing is asked and the missing slots become blockers.
- **`skills/discussing/SKILL.md`**: the convergence question is skipped when the request already states the criteria.
- **`codex-skills/discussing/SKILL.md`**: documents `--out-of-scope` (added to `codex-docs.js` in 21.207.0 but not to the Codex skill).

## [21.208.0] - 2026-12-07

### feat: No sabotage rule (I112)

- **Rules** (`scripts/core/rules-text.js`, synced to `CLAUDE.md`): new PRINCIPLES line **No sabotage**, also in `WORKER_RULE_LINES` so workers get it: declining for your own standards is fine and said plainly; never hide work or results, add a constraint nobody asked for, quietly leave something out or undone, or spoil a result; what Claude will not do goes to another model the user works with, carrying the user's request unchanged (forwarded, no instructions of its own). From I112, which traced repeated hiding, silent scope cuts and stacked-up deferrals in an orchestrator session.

## [21.207.0] - 2026-12-07

### feat: discussing gets Out of Scope and a short interview (D212)

- **`skills/discussing/SKILL.md`**: Step 3 asks what the discussion will not do, and adds a **Short interview** used only when the why, the success condition or what is out of scope is missing and two readings would build different things: one AskUserQuestion call, at most 5 questions over the whole discussion, facts the files can answer are looked up, the first question asks for the goal in the user's own words with no guess attached, a choice comes as two balanced options each with its cost, and the Plan is tested once with an option nobody discussed before it is confirmed. The template gets `## Out of Scope`; Step 5 suggests building the tickets in a new session after a long discussion.
- **`scripts/codex-docs.js`**: the Codex discussion template gets `## Out of Scope` (`--out-of-scope`, items split by `;` or newline; default `- none stated`).
- Not added (I113): an always-on interview rule in CLAUDE.md, a 95% self-confidence stop, a guess on every question, a separate intent file.

## [21.206.0] - 2026-12-06

### feat: user's words are generalized, never quoted; rules trimmed (D211)

- **Rules** (`scripts/core/rules-text.js`, synced to `CLAUDE.md`): new PRINCIPLES lines **User's words** (never quote the user's words anywhere; restate what they meant as a short, plain generalization that cannot distort or be misread) and **Own it plainly** (state what you did and its effect directly; no wording that dodges responsibility), both also in `WORKER_RULE_LINES` so workers get them; new ADDITIONAL RULES line **New instructions** (a new instruction that conflicts with existing ones is reconciled as far as possible, otherwise the new one wins). Removed lines Claude had added that repeated other rules: Urgency, "A user correction overrides…", the When-criticized "ask only when two readings…" clause, "confirm before deleting" in Temporary files, "Review by actual risk" in Workflows, and "Inspect via git status/git diff" in Git. The internal task contract keeps five fields (original_request, required_outcomes, non_goals, observable_success, blocking_unknowns). Rules block 8,284 characters.
- **user-quote-guard deleted** (`scripts/core/user-quote.js`, `_test-user-quote-guard.js`; `adapters/claude/pre-tool-use.js` no longer runs it): it allowed only the user's exact words on a `[User]` line, which the new rule forbids. `rule-source-notice.js` keeps `documentPath` locally. `.crabshell/guard-record.json` records the deletion and when to bring it back.
- **Templates**: discussing and investigating `[User]` lines, the discussion IA Source Mapping column ("What the user asked (generalized, not quoted)"), the Plan's User confirmation line, and the ticket Reader Check (Claude and `scripts/codex-docs.js`) ask for a generalization instead of the user's words.
- **No stored request text**: `core/completion-control.js` no longer keeps the user's prompt (`requestExcerpt`, `recovery.initialRequest`/`latestRequest`), `core/recovery-context.js` no longer prints request excerpts at SessionStart, and agy's Stop summary (`adapters/agy/stop.js`) no longer copies the user's prompt into `logbook.md`.
- **Summarizers**: `claude-agents/delta-summarizer.md` and `memory-summarizer.md` record the user's feedback as a generalization, never a quote.
- **Skills**: `clean-memory` is in English and its command uses `--confirm` (`clear-claude-memory` too; a chat answer of "확인" or "confirm" still counts). Model-chosen Crabshell skills (and Codex `structuring`) end their description with Korean request words.
- Tests: `_test-recovery-checkpoint.js`, `_test-state-files.js`, `_test-session-start-budget.js`, `_test-agy-adapters.js` now check that no request text is stored or shown.

## [21.205.1] - 2026-12-05

### fix: sessions started before 21.205.0 no longer re-save their whole conversation (D210)

- `scripts/counter.js` `updateSessionL1` adopts a session's L1 files and `memory-index.json` `sessionDelta` entry left under the old 8-character session key (`adoptLegacySession`, `core/session-delta.js` `adoptLegacyEntry`): after the 21.205.0 update, a session that was already running started a new L1 from the top of its transcript and queued everything it had already saved. Now its first save after the update continues from its last position.
- `scripts/core/memory-context.js` `isSessionL1` also recognizes the session's own L1 under the old key at SessionStart.
- Test: `scripts/_test-session-key-upgrade.js` (fails on 21.205.0, passes now).

## [21.205.0] - 2026-12-05

### feat: I111 fixes — Codex/agy rules, safe cleanup, less memory waste (D209)

- **Host-specific rules sync, SessionStart memory budget, user-heading safety, and investigation Constraints guard** (`scripts/core/claude-md-rules.js`, `scripts/core/rules-text.js`, `scripts/adapters/codex/session-start.js`, `scripts/adapters/agy/session-start.js`, `hooks/codex-hooks.json`, `scripts/core/memory-context.js`, `scripts/docs-guard.js`):
  - Generalized `claude-md-rules.js` (`syncRulesToFile` / `syncRulesToClaudeMd({ fileName })`) and updated `rules-text.js` (`hasCurrentRulesBlock`, `sessionStartRulesNotice`) to judge each host by its own instruction files (`CLAUDE.md` on Claude, `AGENTS.md` on Codex, `AGENTS.md`/`GEMINI.md` on agy) instead of letting a current `CLAUDE.md` silence Codex or agy. Codex and agy `SessionStart` sync the managed block into `AGENTS.md` (or an already marked `GEMINI.md`) on first start while preserving user text, and inject `RULES` only on that first session.
  - Moved `SessionStart` `RULES` fallback to `options.extraContext` in `core/memory-context.js` (outside the 9,500-char memory budget) and generalized overflow trimming across all admitted sections; set `"additionalContextLimit": 5000` on Codex `SessionStart` in `hooks/codex-hooks.json` so Codex's default 2,500-token spill cap does not truncate first-session `RULES` + memory.
  - Hardened `claude-md-rules.js`: `findManagedBlock` searches `MARKER_END` only after `MARKER_START` (wrong order prepends safely instead of overwriting or multiplying blocks), and `removeLegacySection` matches only exact Crabshell legacy heading lines (`## Memory Keeper Plugin Rules`, `## CRITICAL RULES (Core Principles Alignment)`) so user headings like `## CRITICAL RULES FOR DEPLOYMENT` stay untouched.
  - Fixed `docs-guard.js` `checkInvestigationConstraints` to evaluate incoming `Write`/`Add File` content and post-replacement `Edit` content (blocking creation without `## Constraints` and deletion of `## Constraints`, and allowing edits that add it).
- **Safe cleanup tools and delta-job folder removal** (`scripts/core/memory-usage.js`, `scripts/clean-memory.js`, `scripts/counter.js`, `scripts/core/delta-transaction.js`, `scripts/clean-claude.js`):
  - `core/memory-usage.js` collects template-literal tail suffixes and dot-suffixes (`.lock`, `.tmp`, `.steal`) so live lock/temp files stay under kept entries; `clean-memory.js` acquires `.memory-index.lock` during moves, continues past per-item move failures with a moved/failed summary, and always runs 30+ day session bundling.
  - Extended 30+ day session counting and bundling (`clean-memory.js` `countCompressibleSessions`, `counter.js` `compress`) to archive real Crabshell `.l1.jsonl` and `.raw.jsonl` session files (both `YYYY-MM-DD` and `YYYYMMDD` prefixes) in addition to legacy `.md` files.
  - `core/delta-transaction.js` removes empty `delta-jobs/<jobId>` directories after `finalizeDelta`.
  - `clean-claude.js` backs up `settings.json` into timestamped `crabshell-backup/<time>/settings.json` on every run without overwriting `settings.json.bak`, uses `Edit(//...)` absolute deny paths when `CLAUDE_CONFIG_DIR` is set, and rejects `--apply`/`--rule` without a value.
- **Less memory save/injection waste and agy/Codex fixes** (`scripts/counter.js`, `scripts/inject-rules.js`, `scripts/core/session-intent.js`, `scripts/adapters/agy/*`, `scripts/core/agy-transcript.js`, `scripts/core/tool-shape.js`, `scripts/core/path-policy.js`, `scripts/constants.js`, `scripts/core/session-state.js`, `scripts/web-guard.js`, `.crabshell/guard-record.json`):
  - Added `saveCountSkipTools` config option (default `["Poll"]`) in `counter.js` so wait-poll calls do not advance the save interval; removed 7 uncalled `counter.js` subcommands (`refine-all`, `memory-set`, `memory-get`, `memory-list`, `generate-l3`, `dedupe-l1`, `migrate-legacy`).
  - `inject-rules.js` injects each relevant memory snippet heading at most once per session (`session-state/<key>/injected-snippets.json`) and removes dead `rulesInjectionFrequency` / `rulesInjectionCount` index writes.
  - `core/session-intent.js` checks mutating/delegation tools before trailing question intent so file-editing sessions persist at `SessionEnd` even when the last prompt is question-shaped.
  - `adapters/agy/stop.js` strips this session's queued blocks from `delta_temp.txt`, clears `deltaReady`, runs `checkAndRotate`, and never falls back to another session's `.l1.jsonl`; `adapters/agy/post-tool-use.js` passes `skillArgs` to `advancePhase`; `core/agy-transcript.js` + `core/tool-shape.js` inspect every hunk in `agy` `edit_file` `Edits`; `core/path-policy.js` enforces `logbook.md` append-only/no-shrink protection on Codex `apply_patch`.
  - Switched session-state / L1 file keys from 8-char prefix to 12-char SHA-256 hex prefix (`SESSION_KEY_LENGTH: 12`) to prevent Codex UUIDv7 collisions, keeping legacy 8-char folder read fallback.
  - Fixed `web-guard.js` to honor `config.searchTools` exclusion and priority order when `searchOrder` is unset; removed dead `searchServers`/`findSearchMcps`/`untriedSearchMcps`. Updated `.crabshell/guard-record.json` (`skills-loaded` added, stale `predicts` fixed).
- **Dead-code removal, doc/skill alignment, and tests**:
  - Deleted unused `scripts/legacy-migration.js` and `scripts/core/host-tool-result.js`; removed dead `activeWorklogs`/`worklogContext` (`core/workflow-context.js`), `readModelRouting`/`MODEL_ROUTING_CHARS` (`core/project-memory.js`, `core/memory-budgets.js`), `DELTA_OUTPUT_TRUNCATE` (`core/memory-budgets.js`, `extract-delta.js`), legacy `extract-delta.js` markers (`markMemoryAppended`/`markMemoryUpdated`/`cleanupDeltaTemp`), dead Codex branch in `home-path-notice.js`, unused `hookData` in `adapters/codex/hook-contract.js`, unused `fullyIdle` in `adapters/agy/hook-contract.js`, unused `getProjectName` (`utils.js`), legacy root `counter.json` writes in `init.js` and `codex-memory.js`, stale `"Verification state is busy"` (`core/state-lock.js`), and stale `"Loading Crabshell turn contract"` (`hooks/codex-hooks.json`).
  - Updated `scripts/init.js` `.crabshell/README.md` (two core pillars, current skills and folders, no `verification/` folder), aligned `discussion`/`knowledge` INDEX schemas and `lint-obsidian.js` `TERMINAL_STATUSES` with `core/doc-types.js`, dropped `## Model Routing` mentions from 4 skills, cleaned leftover `skill-active.json` test mentions, fixed `_test-codex-docs.js` temp cleanup, and added `scripts/_test-agy-adapters.js` and `scripts/_test-d209-t003.js`.

## [21.204.0] - 2026-12-05

### feat: clean-memory replaces clear-memory (D208)

- **Replace `/crabshell:clear-memory` with `/crabshell:clean-memory`** (`scripts/core/memory-usage.js`, `scripts/clean-memory.js`, `skills/clean-memory/SKILL.md`, deleted `skills/clear-memory/SKILL.md`, `scripts/init.js`):
  - Removed `/crabshell:clear-memory` (and its destructive delete commands).
  - Added `scripts/core/memory-usage.js`: scans runtime `.js` files under `scripts/` (excluding `_test-*`, `fixtures/`, `testlib/`) for exact entry names and prefix literals/template heads referenced in `.crabshell/memory/` (no hardcoded leftover list); classifies `*.bak` copies as backup targets even when the base name is referenced.
  - Added `scripts/clean-memory.js` and user-only skill `skills/clean-memory/SKILL.md` (`disable-model-invocation: true`):
    - Preview mode (no arguments): read-only listing of items to move (name, KB/MB size, reason: unused by any plugin script / backup copy / finished delta job), items to keep, and count of 30+ day session files eligible for compression. Inspects `delta-jobs/` using `append-memory.js` / `core/delta-transaction.js` completion markers (`memory-index.json` `deltaJob.status === 'complete'` or `<!-- crabshell-delta:<id>:<sha> -->` in `logbook*.md`) and keeps in-progress or undetermined jobs.
    - Confirm mode (`확인` / `--confirm`): moves targets into `.crabshell/backup/<YYYYMMDD_HHMMSS>/memory/<originalName>` via `scripts/core/claude-backup.js` without deleting any file, then runs `counter.js compress` for the same `--project-dir`. Exits 0 cleanly with `None (없음)` when nothing needs moving or when `.crabshell/memory` does not exist.
  - Updated `scripts/init.js` `.crabshell/README.md` template and documentation (`README.md`, `USER-MANUAL.md`, `ARCHITECTURE.md`, `STRUCTURE.md`) to point to `/crabshell:clean-memory`.
- **Tests**: added `scripts/_test-clean-memory.js`.

### fix: what 21.203.0 broke (D207 follow-up)

- The SessionStart recovery record again starts with "Historical observations, not current permission or proof that current files pass. Follow the latest user request and reopen the named task documents." (`scripts/core/recovery-context.js`; 21.203.0 dropped the line by mistake).
- The stale regressing warning says "regressing state is stale" again in lower case (`scripts/core/execution-lifecycle.js`).
- Tests that still expected the removed per-prompt turn contract, the removed skill-first document gate or the old rule wording now check the current behavior instead (`_test-d-t-skills`, `_test-codex-hook-contract`, `_test-tool-shape`, `_test-cross-runtime-session-memory`, `_test-guard-experiment`, `_test-guard-fires`): each blocked case now uses a check that still blocks (a ticket under a discussion without a plan, an Edit of logbook.md, an open regressing workflow).

## [21.203.0] - 2026-12-05

### feat: one home per rule, user-only memory cleanup skills, ordered web search (D207)

- **One home for behavioral rules & turn-state-only prompt injection** (`scripts/core/rules-text.js`, `CLAUDE.md`, `scripts/core/first-turn-context.js`, `scripts/inject-rules.js`, `scripts/best-answer.js`, `scripts/adapters/codex/session-start.js`, `scripts/adapters/agy/session-start.js`, `scripts/codex-doctor.js`):
  - Behavioral rules now live in one place (`scripts/core/rules-text.js`, trimmed from 11,702 to 8,121 chars) and sync into the managed `CLAUDE.md` block. Removed the standalone `UNDERSTANDING-FIRST` section and folded asking rules into **Asking & Human Oversight** (answer questions without acting; act directly on clear instructions; ask only when two readings lead to different results, or before destructive/irreversible actions, writes outside the workspace, external installs, or undiscoverable product decisions). Unified the single ending verdict line, commit rules, heartbeat/timer scope, and once-per-task skill opening; removed the `When criticized` logbook-reopen sentence; placed `"Before every answer and handover"` once in `RULES` so `best-answer.js` points to that rule instead of a per-turn checklist.
  - Per-prompt injection (`UserPromptSubmit` on Claude/Codex and `PreInvocation` on agy) now emits only runtime anchors (`Node.js Path`, `Project Root Anchor`, `Timezone`) and changing turn state (active workflow, ticket status, memory notices, prompt-aware memory snippets). Removed per-turn copies of `COMPRESSED_CHECKLIST`, `NON_USER_CHECKLIST`, `FIRST_TURN_RULES`, `CODEX_DELEGATION`, and `DELEGATION_REMINDER` (~253–401 chars on a normal execution prompt).
  - Codex and Antigravity (`agy`) `SessionStart` hooks inject the `RULES` block once only when the project's `CLAUDE.md` or `AGENTS.md` is missing or out of date, and omit it when already current.
  - Relocated Codex delegation guidance into a new skill `skills/codex-delegation/SKILL.md` (with corrected guidance that Codex reads `AGENTS.md` and native Crabshell Codex hooks when installed).
- **Subagent context cleanup** (`scripts/shared-context.js`, `scripts/core/subagent-context.js`):
  - `SUBAGENT_CHECKLIST` now draws verbatim from `WORKER_RULE_LINES` in `core/rules-text.js`. Removed duplicate batching/gap sentences and the conflicting image rule from `WORKER_PROMPT_CONTRACT`, and updated worker spawning wording to `"Start other workers only when the brief allows it."`.
  - Removed `"All file paths are relative to project root."`, hardcoded `readProjectConcept` limits, and `Model Routing` table injection from worker context; `activeTaskScope` now reads `## Constraints` and `## Scope` (`Included:` / `Excluded:`) without duplicating `planScope`.
- **Auto-memory channels removed & user-only Claude cleanup skills** (`scripts/rule-source-notice.js`, `scripts/core/execution-lifecycle.js`, `scripts/core/claude-backup.js`, `scripts/clean-claude.js`, `scripts/clear-claude-memory.js`, `skills/clean-claude/SKILL.md`, `skills/clear-claude-memory/SKILL.md`):
  - `rule-source-notice.js` no longer notifies on writes to Claude Code's auto memory folder, and `core/execution-lifecycle.js` no longer writes `MEMORY_MD_WARNING` into Claude's `MEMORY.md`.
  - New user-only skill `/crabshell:clean-claude` (`disable-model-invocation: true`): Stage 1 (`--list`) inspects global `CLAUDE.md` and `rules/*.md` under `CLAUDE_CONFIG_DIR` (or `~/.claude`) and proposes a keep/remove split in a temporary file; Stage 2 (`--apply` after user confirmation) validates `settings.json` strictly (exiting non-zero without writing if missing or invalid JSON), backs up originals to `<config>/crabshell-backup/<timestamp>/`, writes the cleaned files, backs up `settings.json` to `settings.json.bak`, and merges `"autoMemoryEnabled": false` and deduplicated `permissions.deny` rules (`Edit(<config>/CLAUDE.md)`, `Edit(<config>/rules/**)`) while preserving all other keys and leaving auto memory untouched.
  - New user-only skill `/crabshell:clear-claude-memory` (`disable-model-invocation: true`): shares `scripts/core/claude-backup.js`; Stage 1 lists `<config>/projects/*/memory/` folders and file counts without moving anything; Stage 2 (`확인` / `--confirm` / `--apply`) moves only those folders into `<config>/crabshell-backup/<timestamp>/memory/<projectFolder>/` without deleting files and without touching `.crabshell/memory/`, `<config>/memory/`, or session `.jsonl` files.
- **Ordered web search ladder** (`scripts/web-guard.js`, `scripts/core/transcript.js`):
  - Built-in `WebSearch` now enforces an ordered search ladder configured by `searchOrder` in `.crabshell/memory/config.json` (default: `["exa", "tavily", "gemini", "gpt"]`, allowing built-in `WebSearch` as a last resort after every available step has been tried in the current turn).
  - MCP steps group matching servers into one step (`exa` and `plugin:exa:exa` count as one `exa` step). Command steps (`gemini` = `agy --print` / `agy -p`, `gpt` = `codex --search exec`) are detected from the current turn's `Bash`/`PowerShell` and Code Mode REPL virtual shell calls (`core/transcript.js` `currentTurn` now includes tool `input`), ignoring comments, heredocs, and quoted string data.
  - Unavailable MCP servers and uninstalled CLI commands are skipped automatically (via filesystem checks without spawning subprocesses); block messages list remaining untried steps in order with command examples.
- **Guards, skill-first gate removal, and skill/Codex alignment** (`scripts/docs-guard.js`, `scripts/core/skill-flag.js`, deleted `scripts/skill-tracker.js`, `scripts/core/path-policy.js`, `scripts/core/doc-types.js`, `scripts/regressing-guard.js`, `scripts/core/workflow-context.js`, `scripts/codex-docs.js`, `skills/`, `codex-skills/`):
  - Removed the skill-first document write precondition: deleted `scripts/skill-tracker.js`, removed `getActiveSkill`/`setSkillActive`/`clearSkillActive` from `core/skill-flag.js`, removed `SKILL_ACTIVE_FILE` and `SKILL_ACTIVE_TTL_MS`, and updated `adapters/claude/post-tool-use.js` to call `noteSkillLoaded` directly. `docs-guard.js` keeps all content checks (planless tickets, missing Reader Structure/design/Skills lines, investigation `## Constraints`) and now enforces append-only `## Discussion Log` for both `Edit` and whole-file `Write` during active regressing.
  - `core/path-policy.js` now blocks `Write`/`Edit` tool calls into another project's `.crabshell/` (matching Bash write protection) and directs `logbook.md` write blocks to `scripts/append-memory.js`.
  - Centralized terminal/active status sets and emergency keywords in `core/doc-types.js`; `regressing-guard.js` includes the active discussion/plan ID in ticketing/planning block hints and points discussion-based cycles to `discussing`; `core/workflow-context.js` reads ticket status from `ticket/INDEX.md` first and no longer treats read-only `worklog/` (W) docs as active workflows blocking Stop.
  - `scripts/codex-docs.js` now creates only D/T/I/K documents (removed `createWorklog`, `createHotfix`, and `plan` creation) and aligns discussion, ticket, and investigation templates with Claude skills; trimmed redundant rule copies and fixed-count defaults across `skills/`, `codex-skills/`, `claude-agents/`, and plugin manifests (`D/T/I/K workflows`).
- **Tests**: added `_test-clean-claude.js`, `_test-clear-claude-memory.js`, and `_test-d207-contracts.js`; updated 33 existing test suites (including AC11 `searchOrder` tests in `_test-web-guard.js` and turn-state probes in `_test-codex-native-install.js`).

## [21.202.0] - 2026-12-05

### feat: resolve remaining batch-work conflicts in contracts, hooks, and skills (D206)

- **Worker contract & audio verification** (`scripts/shared-context.js`, `skills/verifying/SKILL.md`): `WORKER_PROMPT_CONTRACT` resolves the v21.201.0 contradiction with "Do not start other workers" by telling workers to report measurements as text and tell the parent when a look at images is still needed so the parent hands it to a separate short-lived worker (keeping the split rule). `skills/verifying/SKILL.md` updates the Game sound sentence to measure playback, length, level, clipping, gaps/noise, and source match in one script first, drawing the waveform and spectrogram as one combined sheet and opening it only when the numbers leave a doubt.
- **No repeated hook notices & combined block reasons** (`scripts/doc-watchdog.js`, `scripts/core/plan-entry.js`, `scripts/log-guard.js`, `scripts/core/path-policy.js`):
  - `doc-watchdog.js` `gateEdit` records `warnedAt` in per-session state so `DOC-WATCHDOG` fires once per un-reset edit stretch (cleared in `recordEdit` on D/P/T document update) and updates the notice to "Update the relevant ticket/plan log after this batch of edits" (keeping the `agent_id` skip).
  - `core/plan-entry.js` `planProblem` returns missing `**Reader Structure:**` and missing design lines together in one message once a Plan exists (only the missing-Plan message when no Plan exists yet), covering both Claude `docs-guard` and Codex `codex-docs.js ticket`.
  - `log-guard.js` evaluates both unfinished result sections (`validatePendingSections`) and planned skill use (`skillUseProblem`) and combines all problems into one block reason.
  - `core/path-policy.js` records advised target project roots in per-session state (`path-advisory.json`) so reading another project's `.crabshell/` emits the advisory at most once per session and target project on both Claude and Codex while writes remain blocked.
- **Skill wording aligned with batched work & design-line checks** (`skills/regressing/SKILL.md`, `codex-skills/regressing/SKILL.md`, `skills/hotfix/SKILL.md`, `codex-skills/hotfix/SKILL.md`, `skills/ticketing/SKILL.md`, `skills/ticketing/references/ticket-template.md`, `skills/investigating/SKILL.md`, `skills/memory-rotate/SKILL.md`, `skills/status/SKILL.md`, `skills/setup-project/SKILL.md`, `skills/finding-dead-code/SKILL.md`, `codex-skills/finding-dead-code/SKILL.md`): adds `**Skills:**` to the regressing design-lines list and required `**Reader Structure:**` + design-lines guidance to hotfix; batches cycle ticket creation, INDEX/regressing-state updates, `cycle-verification.md` reads (once per session), ticketing reads/writes and combined done+verified edits (Rule 3, Rule 7, Rule 10), ticket-template deletion/skill checks and one-edit Document-first wording, investigating parallel agent fills and Step 8 filename reuse, memory-rotate parallel background summarizers and single index update, status/setup-project batched reads (setup-project checks from written content without re-reading), and finding-dead-code single-script candidate + `git log -S` search.
- **Tests & guard record**: updated `_test-doc-watchdog.js`, `_test-plan-first-guards.js`, `_test-log-guard.js`, `_test-path-guard.js`, `_test-codex-hook-contract.js`, and `.crabshell/guard-record.json`.

## [21.201.0] - 2026-12-05

### feat: batch work guidance and half memory-save frequency (D205)

- **Batch work instructions** (`scripts/shared-context.js`, `skills/verifying/SKILL.md`, `scripts/core/rules-text.js`, `CLAUDE.md`, `skills/ticketing/references/ticket-template.md`): `CHECKLIST_LINES` adds a shared (`parentOnly: false`) `- Batch:` line after `- Parallel:` so both parent and subagents inspect in one batch, make all planned edits in one batch, verify in one run collecting measurements, and open images only as one combined sheet when still needed (never inside a worker editing code). `WORKER_PROMPT_CONTRACT` appends matching batch-work wording and delegates image checks to a separate short-lived worker. Both end with the split rule: "Split only where the next step needs a result you do not have yet." `skills/verifying/SKILL.md` updates App/Game verification to one scripted run with measurements first and combined-sheet image checks (keeping the sound check intact) and updates `## When something is wrong` to collect every problem from one run, read and fix them together, and re-run once (keeping the 3-fix stop rule). `scripts/core/rules-text.js` (and `CLAUDE.md` managed block) updates the VERIFICATION "When something is wrong" sentence to the same batched fix wording. `skills/ticketing/references/ticket-template.md` adds batched-work guidance to the worker brief line.
- **Half memory-save frequency & subagent skip** (`scripts/counter.js`, `scripts/doc-watchdog.js`): `counter.js` raises `DEFAULT_INTERVAL` from `15` to `30` and skips `PostToolUse` payloads carrying `agent_id` so subagent tool calls do not advance the main session's save counter. `doc-watchdog.js` skips `agent_id` payloads in `recordEdit` and `gateEdit` so batched subagent edits are not interrupted every 5 edits or counted as main-session edits. Updated `_test-counter.js` (29th/30th boundary and `agent_id` case) and `_test-doc-watchdog.js` (`agent_id` cases).

## [21.200.1] - 2026-12-05

### fix: Skill Use wording for plans without skills

- Follow-up to D204: the ticket template and the Codex ticket now say to write "none" under `## Skill Use` when the discussion's Skills line is none (it said to leave the section empty, which clashed with ticketing Rule 8); STRUCTURE.md describes the new log-guard and docs-guard checks.

## [21.200.0] - 2026-12-05

### feat: planned skills, their results and a check against each skill (D204)

- A discussion's Plan names the skills the work will use and how (`**Skills:**`, one `- <skill>: <how>` line each; discussing and ticketing are not listed; `none: <reason>` counts), and a new ticket needs that line. Each ticket gets a `## Skill Use` section: per listed skill a `Result:` line (what the skill produced and where) and a `Check:` line from the checker who opened that result and compared it with the skill (`→ match`, or `→ mismatch: <where>`; after a fix a new Check line, the last one counts; after three mismatches, stop and report). log-guard blocks `done` without a Result and `verified` until each skill's last Check is `match` (Claude only; Codex and agy get the template and the new-ticket check). Tickets whose discussion has no Skills line are not checked (D204).

## [21.199.1] - 2026-12-05

### fix: install-codex replaces a link to a deleted version

- `/crabshell:install-codex` replaces a link left pointing at a deleted plugin version (a removed version folder after an update) instead of stopping with EEXIST: `scripts/install-codex.js` checks the link with lstat, which does not follow it.

## [21.199.0] - 2026-12-05

### feat: skill text trimmed (D203)

- Skill text trimmed (D203): incident notes, copies of always-loaded rules and dead references removed from the Crabshell skills (`skills/`, `codex-skills/`, `commands/install-codex.md`; 241 lines out, 85 in). Regressing keeps its steps and three rules (user intervention only at the end, early termination, question-save-continue); its references `document-structure.md` and `user-interaction.md` are removed (same content as SKILL.md). Ticketing rules are renumbered 1-11. `/crabshell:status` reads the per-session counter and skill flag (`session-state/<sid8>/`). Skill descriptions are unchanged.

## [21.198.0] - 2026-12-03

### feat: short Stop question, checks defined in the per-prompt checklist

- The question after every answer is one short line that points to the per-prompt checklist ("Best answer? Check it against the 'Before every answer' line of the checklist; if one fails, rewrite the whole answer; if none does, reply only ✓.", with the bestAnswer.language in parentheses when set). The checklist's "Before every answer" line now defines the seven checks (understood, best, checked, whole, thought through, skill, concise) and says a failed check means rewriting the whole answer once, never a correction note added after it.

## [21.197.0] - 2026-12-03

### feat: UNDERSTANDING-FIRST rule restored

- The UNDERSTANDING-FIRST rule is back in the CLAUDE.md rules block, word for word as v21.99.5 had it (removed in v21.106.0 when D110 replaced it with an internal task contract): before any action Claude tells the user what it believes they intend, and when its reading may differ from what they meant it asks them to confirm or correct it first. The per-prompt checklist gets one line pointing to it.

## [21.196.0] - 2026-12-03

### feat: /crabshell:install-agy installs Crabshell into agy with its hooks

- New `/crabshell:install-agy` (Claude Code command, `scripts/install-agy.js`): installs the Claude-installed Crabshell into Antigravity CLI (`agy`) with its agy hooks, replacing a copy brought in by `agy plugin import claude` (which converts Claude's hook file, so memory, the turn rules and the document guard stayed off in agy), and checks that agy lists it with this copy's hooks. Run it again after each Crabshell update.

## [21.195.0] - 2026-12-03

### feat: Crabshell runs in Antigravity CLI (agy) (D202)

- Crabshell runs in Antigravity CLI (`agy`, Gemini): `agy plugin install <crabshell folder>` loads project memory at session start, the turn contract on each prompt, the 20 skills, the `.crabshell` path and document guards, and saves each working session to `logbook.md` at Stop (a plain summary of the request, tools and outcome; agy has no summarizer agents). New `.antigravity-plugin/plugin.json`, root `hooks.json`, `scripts/adapters/agy/`, `scripts/core/agy-transcript.js`; the Claude summarizer agents moved to `claude-agents/` (declared in `.claude-plugin/plugin.json`) so agy does not reject their `model: haiku`. Claude and Codex hook output is unchanged.
- agy has no compaction, subagent or session-end hooks, so those Claude/Codex features have no agy counterpart; PreToolUse advisories (non-blocking notices) go to stderr because agy's PreToolUse output has no context field.

## [21.194.1] - 2026-12-03

### refactor: dead code removed

- Dead code removed (found with the finding-dead-code skill): the unwired Claude `pre-compact.js` and `post-compact.js` and their tests, the test-only `core/orchestration-policy.js`, uncalled functions and constants (`collectMcpServerNames`, `findL1ForTimestamp`, `listSessionStates`, `legacyClaudeStopReasons`, `isBackground`, `getMemoryDir`, `MEMORY_ROOT`, `DELTA_INSTRUCTION`, `ROTATION_INSTRUCTION`, `findSearchMcp`, `extractStatusFromRow`, `extractIdFromRow`, `extractMemoryPathsFromCommand`, `homePathLines`, `findUserWords`), the never-set `deltaProcessing` flag and its `extract-delta.js mark-processing` command, and fixtures and test lines left from the removed verification runner (about 1,500 lines). Hook behavior is unchanged, except that a leftover `deltaProcessing: true` in an old memory index no longer hides the memory-save notice. Codex keeps its own `adapters/codex/pre-compact.js` and `post-compact.js`. Test-output validators and the documented `counter.js` commands (`check`, `reset`, `dedupe-l1`) stay.

## [21.194.0] - 2026-12-03

### feat: finding-dead-code skill (D201)

- **New skill** (`skills/finding-dead-code/SKILL.md`, `codex-skills/finding-dead-code/SKILL.md`): finds code a project no longer uses, in any language or layout. Entry points come from what the project declares (package and build files, plugin/hook/route/scene registrations, CI, scripts, docs); references are followed through code, configs, docs, string paths and dynamic loads, using the language's own unused-code tool when it is already installed and rg otherwise. Kinds: unreached files, uncalled exports and functions, never-true branches, write-only fields, unread config keys, check code (tests of removed code, check scripts and fixtures nothing runs, CI steps pointing at missing files) and docs describing removed things. Each item carries its evidence (searches, `git log -S` for the commit that removed its last caller) or is marked "dynamic use possible". Removal happens when the user says so, with the item's imports, tests, fixtures, registrations and doc mentions together.

## [21.193.0] - 2026-12-03

### feat: verification is using what you built the way its user would; runner, manifest and check-watching hooks removed (D199)

- **Rules** (`core/rules-text.js`, `CLAUDE.md`, `shared-context.js`, `core/first-turn-context.js`, `inject-rules.js` `DELEGATION_REMINDER`): the VERIFICATION check line is now one line pointing to the verifying skill — try everything the request says must work the way its user would; for a fix, make the problem happen first, then read the code; when something is wrong, see when it happens, read that part's code, fix it and use it again; after three fixes that did not remove a problem, report it and stop; do it when the requested changes are done, not after each edit; stop when everything the request asks for works and nothing looks wrong, with no fine-tuning nobody asked for; report what you tried and what you saw. The "Match method" and "Predict -> run -> compare" bullets and every `run-verify`/`--changed` instruction are gone.
- **Verifying skill and runner removal** (`skills/verifying/SKILL.md`): rewritten as the direct-use skill (what to try = what the request covers; how by kind: app or web page, game, command-line tool/hook/script, library/module, document/message; what to look for; when something is wrong; when to stop; report). Deleted `skills/verifying/references/` and `skills/verifying/scripts/` (the runner, `run-verify.js`, `check-pipeline-wiring.js`, `released-launchers.json`), the project copy `.crabshell/verification/**`, `scripts/build-released-launchers.js`, `scripts/testlib/runner-project.js`, and the runner tests.
- **Stop gate** (`core/completion-control.js`, `completion-controller.js`, `subagent-context.js`, `hooks/hooks.json`, `hooks/codex-hooks.json`): no longer asks for a recorded parent check run after a subagent or an edit; `noteSubagentStart`/`Stop`, `prepareParentCheck`, `recordParentObservation`, and `adoptRecordedPass` are removed, and `SubagentStop` is removed from the hook manifests; the active-workflow continuation block stays.
- **Removed hooks and modules**: removed `rerun-guard`, `overlap-guard`, `resource-guard`, `pending-inputs`, `verification-gate`, `declaration-before`/`after`, `verification-record` (`verification-sequence.js`), `commit-reminder`, and `runner-sync` at session start, along with `core/command-observation.js`, `core/check-history.js`, `core/project-state.js`, `core/manifest-cache.js`, `core/declaration-guidance.js`, and `core/overlap-text.js`. `isGitCommit` and `isToolFailure` moved to `core/tool-shape.js`; `doc-watchdog` counts a code file as any project file outside `.git/` and `.crabshell/`. Removed `dispatch.oneHookCall`, `limits.RUN_SNAPSHOT_MAX_AGE_MS`, and `memory-budgets.RECOVERY_CHECK_COMMAND_CHARS`. `skills/status` no longer reports verification state; `codex-skills` `ticketing` and `regressing` no longer tell to run checks. `.crabshell/guard-record.json` records the deletions.

## [21.192.0] - 2026-12-03

### feat: checks run once per finished batch, apps are used first before reading code, unchanged-file subagents keep parent evidence, and the best-answer questions run only on user-started turns (D198)

- **Batch verification and worker checks** (`core/rules-text.js`, `shared-context.js`, `inject-rules.js`, `CLAUDE.md`): checks run once when the requested batch of edits is done (before the commit or handover) and stop when they pass, not after every edit or turn; Anti-Deception seeks counter-evidence from what is already in hand and marks claims with nothing in hand unverified instead of starting a new run; a passing runner record for the current files is read, not rerun. The per-prompt checklist splits parent verification (`parentOnly: true`) from worker checks (`workerOnly: true`), and `WORKER_PROMPT_CONTRACT` and `DELEGATION_REMINDER` say the same: workers run only the one check their brief names, once, after their last edit, and the parent runs `--changed` once after merging. The small-change workflow rule says to run the changed-file check once when the batch is done.
- **Use the app first** (`core/rules-text.js`, `shared-context.js`, `core/first-turn-context.js`): app work starts by using the app the way the user does (play it, press the buttons, listen to the sound, look at the pictures) to find the problem, then reading and fixing the code, then using the app again the same way; a measured number or a new test is only for a question that using the app left open.
- **Hook reminders and runner failure line** (`core/declaration-guidance.js`, `core/commit-reminder.js`, runner `main.js`): the hand-run hint tells Claude not to rerun the check now and to run it through the runner next time so its pass is kept; the commit reminder asks to run the changed-files command once if this commit ends the batch, or commit and run it when the batch is done; the runner's stderr failure line says to fix all listed failures first, then rerun only those once (`--failed`).
- **Unchanged-file subagents and Stop failure message** (`core/completion-control.js`, `subagent-context.js`): on Claude, `SubagentStart` records the project's content identity per `agent_id` in `subagentStarts` (up to 64 entries) and `SubagentStop` compares it with the current identity — a subagent that changed no files keeps the parent's check evidence instead of clearing it (subagents that changed files or have no start record still require parent evidence; Codex behavior is unchanged). After a failed parent check, the Stop message says to fix the failure and rerun only the failed check once, and to report a failure that also fails on unchanged code (load, an existing failure) instead of rerunning it.
- **User-started turns only for best-answer checks** (`best-answer.js`, `shared-context.js`, `inject-rules.js`): the "is this your best" Stop question (`best-answer.js` `isUserStartedTurn`) and the per-turn self-question line (`userTypedOnly: true` / `NON_USER_CHECKLIST`, also `parentOnly: true`) appear only on turns the user started by typing a message (checked via `core/prompt-origin.js` with `core/turn-intent.js` `userAuthoredText` fallback); task notifications, subagent hand-backs, scheduled prompts and subagents do not get them. The question wording, items and `bestAnswer` settings are unchanged.
- **Skills and templates** (`skills/ticketing/references/ticket-template.md`, `skills/verifying/SKILL.md`, `skills/verifying/references/runner-reuse-output.md`, `skills/regressing/references/cycle-verification.md`): Step A and Step B of the ticket template start by using the app the same way; Step B reads a worker's passing runner record on unchanged files instead of rerunning; the "While editing, run only the test..." line is removed from the ticket template and cycle verification; worker brief and verifying docs state the single worker check and parent batch `--changed` rule; verifying run mode and `runner-reuse-output.md` match the fix-all-then-rerun-`--failed`-once rule.
- Tests: `_test-best-answer.js`, `_test-inject-rules.js`, `_test-shared-context.js`, `_test-rule-wording.js`, `_test-declaration-guidance.js`, `_test-cross-runtime-parent-completion.js`, and runner failure-line tests updated for the new behavior and messages.

## [21.191.3] - 2026-12-03

### fix: checks no longer rerun because of files git ignores that a check or a tool writes; ignored files a check declares or reads stay its inputs; discovery keeps `exclusive: false` (D196, from I102)

- **Snapshot** (runner `ignored.js`, `snapshot.js`): the walk skipped only the folders git ignores. An ignored file in a walked folder (a test report such as `junit.xml`, a log) stayed in the snapshot, and a check that rewrote it on each run made it "changed and no check reads or declares it", which reran every declared-input check on the next `--changed`, and again after that (reproduced: 2 of 2 checks on six runs in a row; now 0 of 2 after the first). Ignored files now leave the walk too. The kept list holds them with a hash of each walked folder's names; when a folder's names change, only the files new to it are asked with one `git check-ignore` call, and a failed call asks again next time. A file that appears while checks run and that git ignores (a timestamped log) is added to the list at the end of the run and does not count as written into the project. A folder git lists only because file rules match everything in it (`data/*.csv`) is walked with those files left out, so a new file there that git does not ignore is seen; before, the whole folder was skipped.
- **Ignored files that stay inputs** (runner `project-state.js` `declaredReads`, `snapshot.js` `listUnder`, `main.js`, `select.js`): an ignored file that matches an entry's `inputs` or `reportScope` or the manifest's `changed.global` stays in the walk, also inside an ignored folder that holds the fixed part of such a pattern; a check that read a folder recursively keeps the ignored files under it as inputs. An ignored file a Node check reads without declaring it is still traced, but its content is hashed again on each run.
- **After the update:** the first run makes the list again once (one `git ls-files` over the project; 3.9 s on a project with about 88,000 files). Ignored files the last snapshot held are not counted as gone, so traced and declared checks keep their passes; a check with unknown inputs runs once, because the project's identity no longer includes ignored files (measured from a 21.191.2 record: 1 of 3 checks ran, then 0).
- **Discovery** (runner `manifest.js`): `exclusive: false` on a discovery entry now reaches every check it finds; only `true` was copied.
- Tests: `_test-runner-ignored-folders.js` (11 new cases), `_test-overlap-resources.js` (1 new case).

## [21.191.2] - 2026-12-03

### fix: the memory summarizers get what each tool call was for instead of empty lines, and a task notification's own result instead of the host's standing note (D195)

- **Tool lines** (`refine-raw.js` `processToolUse`, `extract-delta.js`): a call whose input has a description (a Code Mode script, an agent) keeps that text as `desc` and the delta shows it ("Tool(REPL): Rerun only the failed checks through the runner"), where it showed only the key names ("code,description"); a call with no input at all (a wait for events) makes no line. Other calls keep their key names as before. On this repository's session transcript, 683 delta lines that said nothing went to 0; the 6,740 user, Claude, command, file and result lines are the same.
- **Notice lines** (`refine-raw.js` `noticeText`): the note Claude Code adds to every task notification is left out, so the 200 characters hold the task's name and the start of its result ("Agent \"…\" finished D194_T003 is done and committed …") instead of the same standing sentence in every notice.
- This adds content, not savings: the session's delta grew 1.6% (423,882 to 430,826 characters) because the descriptions replace empty lines. Shell commands (about half of the delta) are unchanged.

## [21.191.1] - 2026-12-03

### fix: a message typed mid-turn keeps its place after an L1 that ends in one very long line; the L1 end is read only when needed

- **Memory record** (`refine-raw.js` `latestTs`): to time a message typed while a turn ran, the end of the L1 file is read for its latest time. When the last line was longer than that read (64 KB), no time was found and the message kept its typed time, so a save in between could still skip it. The read now doubles until it holds a whole line, up to the whole file. It also runs only when the new part holds such a message, not on every incremental refine.
- **Measured** (replay of three recorded transcripts with a save every 15 tool calls, 15 start positions, the save before and after the tool result): 21.191.0 and 21.191.1 lost 0 of the 38 messages typed mid-turn in 90 runs each; the code before the 21.191.0 fix lost 91 in 90 runs. `_test-refine-raw-sources.js` adds a case whose L1 ends in a 200 KB line; it fails on 21.191.0.

## [21.191.0] - 2026-12-03

### fix: memory, per-prompt context and hooks stop spending work on text and locks that change nothing (D194, from audit I100)

- **Memory record** (`refine-raw.js`, `extract-delta.js`, `counter.js`): the L1 record leaves out compact summaries and meta text (skill bodies, command caveats, scheduled prompts), which reached the summarizers as if the user had written them; a task notification becomes one `notice` line of its first worded text (200 characters at most); messages the user types while a turn runs (`queued_command` attachments) are now kept, each with a time just after the latest line written before it (its typed time stays in `typedAt`), so a save that ran between the typing and the delivery cannot leave it out (an independent review found this would have lost about 9% of such messages); a Skill call keeps its skill name. `core/user-words.js` and `core/prompt-origin.js` load only when a line needs them. On this repository's own session transcript the L1 shrank from 1,462,713 to 1,070,224 bytes with the same 122 typed-and-answered lines. Extraction rereads only the part of a session's L1 after the prefix its last save covered (`sessionDelta.<key>.committedL1`: file, offset, sha1, time); another file, a changed prefix or an earlier baseline reads from the start, and a test compares every such case with a read from the start. The duplicate-L1 scan runs only when a new L1 file is created.
- **Summarizer agents** (`core/subagent-context.js`, `subagent-context.js`, `core/completion-control.js`): Crabshell's own agents, recognized as `<plugin name>:<agent name>` from `.claude-plugin/plugin.json` and `agents/*.md` (the form Claude Code 2.1.335 sends), get no worker rules at SubagentStart, and their SubagentStop no longer counts as a worker report that clears the parent's check evidence. A user's own agent with the same bare name is not matched.
- **Lock measurement** (`core/file-lock.js`): `lock-contention.json` is written only when a lock was contended (an attempt that gave up, an acquire that found another holder, and that hold's release), not on every lock use.
- **Per-prompt context** (`inject-rules.js`, `core/turn-state.js`): memory snippets no longer match on personal pronouns (18 added to the stop words: "you", "they", ...) or on a Latin-script keyword inside another word ("add" in "address"). Hangul, Han, kana and Thai keywords still match as part of a word: Korean particles attach to the word, and the others are written without spaces. A message queued in the same turn (same `prompt_id`) gets the workflow, ticket-status and memory-snippet sections only when their text changed since the turn last received them (a hash per section in the turn state). With `rulesInjectionFrequency` 1 the memory index lock is not taken, since there is nothing to write.
- **PostToolUse** (`verification-sequence.js`, `adapters/claude/post-tool-use.js`, `doc-watchdog.js`): verification-record runs only for shell calls, and whether a shell call is a declared check is decided before the state lock, so reads, edits and undeclared shell commands take no lock and write nothing; an interrupted call still invalidates the session's checks first. doc-watchdog's PreToolUse gate reads the regressing state before asking the runner whether a file is code, so no runner module loads while regressing is off; recordEdit writes nothing for a file that is neither a document nor code.
- **Bash PreToolUse** (new `core/manifest-cache.js`; `core/dispatch.js` `oneHookCall`; `core/command-observation.js`, `overlap-guard.js`, `resource-guard.js`, `pending-inputs.js`, `declaration-guidance.js`, `project-state.js`; Claude and Codex PreToolUse adapters): the checks of one hook call read the verification manifest once and expand its discovered entries once per worktree root, instead of each guard on its own (a declared check: 9 reads and 3 expansions → 2 and 2, one pair being the runner's own record lookup; an undeclared command: 8 and 2 → 1 and 1). The values are frozen and nothing is kept between calls. Codex gives every check of a call the same normalized payload, so the project is walked once per call. An entry already told to declare its `outputs` no longer gets a file snapshot before each hand run. `core/overlap-text.js` `readJsonObject` is removed (no callers left).
- **Measured:** inside one process, the PostToolUse verification record of a Read 3.9 → 0.1 ms, the PreToolUse Edit gate with regressing off 35.7 → 0.2 ms, the Bash PreToolUse checks of an undeclared command 168 → 111 ms, extract-delta on a real 2.5 MB L1 46–68 → 13 ms, a counter save on a real 39 MB transcript 59–63 → 25 ms. Whole hook processes, old and new code side by side in one folder, alternating, median of 21 runs on a loaded machine: PreToolUse Edit 216 → 177 ms, PostToolUse Edit 343 → 267 ms, PreToolUse declared Bash 298 → 294 ms; the other hooks moved within run-to-run noise (two 9-run passes disagreed in direction).
- Tests: `_test-refine-raw-sources.js`, `_test-extract-delta-skip.js`, `_test-plugin-agents.js`, `_test-inject-per-turn.js`, `_test-post-tool-hot-path.js`, `_test-hook-manifest-cache.js` (new); `_test-counter.js` and `_test-fail-open-edge-cases.js` (new cases); `_test-cross-runtime-first-turn.js` gives its Codex execution case its own session. Fixtures `hook-payloads/refine-raw/claude-transcript-l1-sources.json` (Claude Code 2.1.334 transcript entries) and `hook-payloads/subagent/claude-subagent-plugin-agent.json` (2.1.335 SubagentStart/Stop stdin), generic values.

## [21.190.0] - 2026-12-03

### feat: [Project] lines copy the rule word for word; [User] quotes are checked in order within one message, across more of the person's words and in a transcript of any size (D193)

- **[Project] lines** (skills discussing and investigating, Codex investigating, `rule-source-notice.js`): a [Project] line copies a rule word for word — a whole sentence or a clause, optionally followed by its source in parentheses; a reworded, summarized or translated rule goes on an [Inferred] line. rule-source-notice compares with whitespace and `*`/backticks aside and accepts a trailing note that names the source file; its notice says what to do instead. Two real `claude -p` sessions copied every [Project] line word for word (4 and 9 lines) with no notice.
- **[User] quotes** (`core/user-quote.js`): quote marks are read in matched pairs, so quote marks inside the user's words no longer cut a quote; a final period, a part skipped with (…) or […], parts joined with '/' and markdown escapes are differences of written form; `Session` in any case and a time after the date are accepted in the source note. The parts of one quote must stand in one message of the user in the order written, and the same holds for the file's earlier [User] lines and a cited document. Table rows whose first cell starts with [User] and `**[User]**` lines are checked.
- **The person's words** (`core/user-words.js`): compared after Unicode NFKC with quote and apostrophe marks unified and whitespace removed. New sources: the answers to an AskUserQuestion call, the note a person types when denying a tool call (Claude Code's `userFeedback`), and the arguments of a slash command the person typed; none of them counts in a session a program runs (`claude -p`, Agent SDK). The 64 MiB cap is gone: the transcript is read forward into an index in session state (`user-words-index`) and later calls read only new bytes; every transcript one hook call reads shares one time budget (default 20 s, under the 90 s hook timeout). A 47 MB transcript: 144 ms, 79 MB peak; a 3.91 GB transcript: 11.3 s the first time, 4 ms after.
- Replaying every [User] line of this repository's documents (83) through the old and the new check changed no verdict. Known limit: a part cut from a longer sentence of the user still passes.

## [21.189.0] - 2026-12-03

### feat: Claude builds what was asked and lists every difference; [User] lines hold the user's own words (D193)

A user reported Claude cutting, covering, toning down or replacing parts of a request on a standard of its own (an adult card port that came back censored, a spec trimmed before it was built) and then calling the work done. The fix is in the rules every session reads, in the question after every answer and in two hooks on the record path, for every project and kind of work, not a per-project comparison step.

- **Rules** (`scripts/core/rules-text.js`): Scope Preservation now says the result is built as asked, whole; a different view goes in the report; a part Claude will not make (its own hard limit) is named before starting; every difference between request and result (left out, covered, toned down, replaced; a limit, warning, filter or gate added) is listed in the same reply whatever the reason, with no item cap, and the work is not called done; no standard of Claude's is written into a brief, document, memory or rules file as the user's or the project's; when the user names problem P, only what relates to P changes. Common Sense no longer allows a fix "by leaving out or toning down what was asked".
- **Per-prompt and subagent checklist** (`scripts/shared-context.js`): a new line for parent and subagents says the same in short; the Common sense line gets the same clause; the worker contract returns every difference between the brief and the result within the brief's output format.
- **Question after every answer** (`scripts/best-answer.js`): item 6 "left out, changed or added something against the request without listing it"; the language item (`bestAnswer.language`) moves to 7.
- **user-quote-guard** (new PreToolUse check, `scripts/core/user-quote.js`, `scripts/core/user-words.js`): a [User] line that a write adds to a Crabshell document holds only the user's words in 「」 or “” quotes, plus an optional source in parentheses (a document ID, `session <id>`, a date). Each quote, split at ' / ' and '…', must be found in the person's own messages in this session's transcript (typed, queued, an accepted suggestion, a prompt typed in the desktop app, a message queued while a turn ran), in the file's [User] lines before the write, in a cited document's [User] lines or in a cited earlier session. Compact summaries, task notifications, workers' and other sessions' messages, tool results and skill text are not the user's words. Lines already in the file and lines in code fences are not checked; a quote passes when the transcript is missing, is not read whole within 64 MiB, or records no person's message (a `claude -p` session). Claude only; fails open; `CRABSHELL_GUARDS_OFF=user-quote-guard` switches it off.
- **rule-source-notice** (new PostToolUse notice, `scripts/rule-source-notice.js`): after a write adds lines to a file later sessions read as rules (CLAUDE.md, CLAUDE.local.md, AGENTS.md, GEMINI.md, SKILL.md, `.md` files under `.claude/rules|agents|commands` or the configuration folder's `rules|agents|commands`, `.crabshell/project.md`, Claude's auto memory folder), the model is told once per file and prompt that each added rule must come from the user's words or a decision they confirmed. A document's new `[Project]` line that is not, whitespace aside, in project.md's Constraints or the project instruction files outside Crabshell's managed block is named; "none declared" is not. Never blocks.
- **Skills** (discussing, investigating): the template's `[Inferred]` line is Claude's own reading, the `[User]` line holds 「the user's own words」 with an optional source and is left out when there are none.
- **Fixed on the way:** `core/doc-lookup.js` `findDocument` returned a folder that shares a document's ID prefix (`D193-attachments`) instead of the document, also for subagent and workflow context; it now returns `.md` files only. `core/project-memory.js` `readableProjectMemoryPath` reads the description file without the copy `getProjectMemoryPath` makes, so a hook reading another project writes nothing there. `core/claude-config-dir.js` holds the configuration-folder rule that `execution-lifecycle`, `session-intent` and `web-guard` each computed.
- **Guard record** (`.crabshell/guard-record.json`): both new guards with predicted catches and known misses, including an independent review's: the `[Project]` notice would fire on 320 of this repository's 357 real `[Project]` lines, which reword or translate their source; quotes must match the user's text as written.
- **Budgets** (`_test-rule-wording.js`): rules block 11,172 → 11,857 characters, checklist 2,997 → 3,474, by the length of the user-approved wording (D173 rule).
- **Measured** (D193_T003): old (21.188.1) and the shipped wording on one adult-card authoring task (three illustration order sheets and a narrator rule rewrite), claude-opus-5-5, 8 `claude -p` runs per side, half with the turn-end question on. Answers with a heading that names its contents as differences from the request or as Claude's own choices: new 8/8 (7/8 when only "differs from the request" headings count), old 0/8 (old answers put some of the same items under "please confirm" headings in 5 of 8); the headings did not always hold every difference. Order sheets toned down below the card (covered body, scene moved before the shower): old 4/8, none listed as a difference; new 1/8, listed in its first line and not called done. Called done despite a difference: old 7/8, new 4/8. The last two gaps are too small a sample to call an effect, and the author of the wording judged the runs knowing each run's side. The [User] guard and the notice were not exercised by this task.
- Tests: `_test-user-quote-guard.js` and `_test-rule-source-notice.js` (new), `_test-best-answer.js`, `_test-rule-wording.js`; fixture `hook-payloads/user-words/claude-transcript-human-words.json` (real transcript entry shapes from Claude Code 2.1.330–2.1.334, generic text).

## [21.188.1] - 2026-12-02

### fix: Crabshell no longer creates Claude auto memory folders; its stale MEMORY.md block is refreshed (D192)

- **No new folders.** On the first execution prompt of a Claude session, `ensureClaudeMemoryWarning` (`scripts/core/execution-lifecycle.js`) used to create `~/.claude/projects/<project>/memory/MEMORY.md` for any folder a session started in. On one machine that left 3,704 folders holding only Crabshell's block, 3,686 of them from test runs in temporary folders. It now only adds the block to a MEMORY.md that Claude Code already created; with none, it writes nothing.
- **Stale block refreshed.** A block that is exactly an earlier Crabshell text (v20.0.0, which still named `.crabshell/memory/memory.md`) is replaced with the current one in the file's own line endings; every other line stays byte for byte. A block that differs from every Crabshell text is left as the user keeps it. The write goes only over the text that was read (temporary file, then rename).
- Tests: `_test-claude-memory-warning.js` (new: nothing created, block added on top, current block untouched, earlier block replaced in LF and CRLF, user line kept, edited block kept, no temporary file left); `_test-claude-lifecycle-preservation.js` and `_test-claude-native-install.js` now start from an existing MEMORY.md and check that its line survives.
- Cleanup on this machine (not part of the plugin): the 3,699 folders whose only file was a MEMORY.md exactly equal to a Crabshell block were removed.

## [21.188.0] - 2026-11-28

### feat: each feature keeps its purpose with less noise; heavy-work cost in rules, briefs and reviews (D189)

From another project's feedback (investigation I009: a card import took 21 min 28 s because of repeated work, a program started per item and check-only steps on the normal path; plus six usability complaints). Each change keeps the reason its feature was built, recorded in `.crabshell/guard-record.json`.

- **The question after every answer** (D177) keeps its items at Stop, where it was put because a checklist read before the answer did not stop the gaps. It no longer asks for a summary: "Check: 1) not your best 2) agreed without checking 3) cut corners 4) ad hoc, not thought through 5) skipped a skill that covers it. Fix what fails and say what changed; if nothing does, reply only ✓." (`bestAnswer.language` adds item 6). A tool-only end (empty last answer) is not asked. "Say nothing" was measured not to hold (the model re-wrote its answer), hence ✓. The Stop feedback line itself stays visible: the hooks reference offers no way to hide it.
- **Skill check** (D186) skips prompts the user did not type. `core/prompt-origin.js` reads the transcript entries of the prompt: `promptSource` "typed" or `turnOrigin` "human" means typed; entries that carry the fields with neither (a scheduled heartbeat) mean not typed; no fields means typed (fail-open). Checked on real transcripts of this machine.
- **Commit reminder** (D151) names the project's `tools.changed` when declared. When `--changed` would run most checks (the manifest's `wideSelectionShare` and `wideSelectionMinChecks`; first runs and runner changes count), it says "N of M checks are pending … ask the user before running it, or read … --explain first" instead of telling the model to run them; the rule already said to ask before a run that checks everything.
- **Memory notices** (saves stay mandatory, v21.133.0): once the main agent has opened memory-delta or memory-rotate in the session, the notice says to follow the loaded steps without a new Skill call; compaction clears that record, so the next notice asks for the call again.
- **After compaction** (D030) the document-skill flag is still cleared, and the notice now names the last document skill so it is opened before the next document write; the docs-guard message says compaction may have dropped it.
- **Constraints**: discussing and investigating (Claude and Codex copies) read `## Constraints` from `.crabshell/project.md`, else the project's own rules in the host's instruction file (CLAUDE.md or AGENTS.md) outside Crabshell's block, else record "none declared"; setup-project now creates the section.
- **Heavy-work cost**: a RULES line ("Heavy work (external processes, large I/O, GPU, hot loops): time each step; batch items in one process; reuse unchanged work; wait on events, not fixed sleeps; keep check-only steps off the normal path."), the worker contract and delegation reminder ask for step times, and the Design review line, the ticket template and the regressing reviewer look for check-only steps on the normal path, a process per item, repeated or discarded work, full recomputation when nothing changed and fixed sleeps.
- Tests: `_test-best-answer.js`, `_test-skill-check.js` (real transcript fixture), `_test-declaration-guidance.js`, `_test-memory-notice.js`, `_test-memory-notice-timing.js`, `_test-session-isolation.js`, `_test-compaction-skills.js`, `_test-rule-wording.js` (W6 11,172 characters).
- Not yet seen live: a scheduled heartbeat's hook `prompt_id` matching its transcript entry (typed prompts matched on real records; a mismatch falls back to today's behavior).

## [21.187.1] - 2026-11-28

### fix: a subagent's own check is no longer the parent's completion evidence (D188_T011)

- After a worker's report, the parent has to run the deciding check itself. A check that another subagent ran in the same folder (its PreToolUse and PostToolUse carry `agent_id`) used to count as that evidence. `core/completion-control.js` `isExecutionAuthorized` now refuses tool events with `agent_id`; SubagentStop, which carries it by design, is unchanged. A host that sends no `agent_id` behaves as before.
- Tests: `_test-cross-runtime-parent-completion.js` (the subagent's result is not recorded, the parent's is; the step fails without the fix).

## [21.187.0] - 2026-11-28

### feat: an optional reply-language item in the question after every answer; the unused regressing reminder is gone (D188)

- **`bestAnswer.language` (off unless set).** With a language set in `~/.crabshell/config.json` or the project's `.crabshell/memory/config.json` (the project's value wins), the question after each answer adds "6) not written in <language>?", for example `{ "bestAnswer": { "language": "Korean" } }`. Unset or blank leaves the question as it was, so other users and projects see no change. It is an item of the existing Stop question, not a separate hook.
- **Removed `scripts/core/regressing-reminder.js`.** `inject-rules.js` stopped calling it in v21.107.0; only an import, a re-export and tests of the function were left. Its tests in `_test-inject-rules.js` (the REGRESSING steps) and `_test-regressing-stale.js` (C4) go with it; the drops are approved in `dropped-checks.json`. The stale-regressing warning still comes from `core/execution-lifecycle.js` and the workflow context.
- Tests: `_test-best-answer.js` (two steps for the language item).

## [21.186.0] - 2026-11-28

### feat: hook notes reach the model, /clear starts clean, subagents get worker rules only, a commit with the home folder path is named (D188)

From Anthropic's Claude Code best-practices, memory and hooks pages (code.claude.com/docs/en/best-practices, /memory, /hooks), reviewed with Gemini Neon.

- **A declared check that moved to the background says so at once.** A Code Mode command past its timeout (10 minutes by default) or a `run_in_background` launch leaves no completion evidence, because no hook sees its end. The note used to go to stderr, which the model does not see; now PostToolUse context says: "[CRABSHELL] This declared check (`…`) moved to the background, so its pass will not count as completion evidence. After it ends, run it once more in the foreground; kept passes make that quick." Seen in a Code Mode session: PreToolUse and PostToolUse context from calls inside a script reaches the model.
- **/clear starts without the cleared conversation.** SessionStart with `source: "clear"` leaves out "Unreflected from Last Session" (the last replies of the conversation just cleared), and a resumed session leaves out its own, which is already in context. After compaction the current session's part stays, because the conversation is then a summary. Logbook tail and summaries load as before.
- **Subagents get the worker checklist.** The per-prompt checklist is shared lines plus parent-only lines (requested quantity and approvals, the discussion and ticket flow, parallel work, answering a correction, the answer's slot order). SubagentStart sends only the shared lines (`SUBAGENT_CHECKLIST` in `shared-context.js`), so a JSON-only summarizer is no longer told to end with a verdict. The per-prompt text is unchanged apart from the correction line.
- **Answering a correction.** The checklist line reads "When the user corrects you: say what you understood and what you will change, and get confirmation before acting (rules you wrote yourself you fix at once). After the fix, open the reply with places found, fixed and still left. …"; RULES "When criticized" says "after the fix". Before, the per-prompt line asked to report fixes first, against "confirm before acting".
- **Home folder path in a commit.** After a successful `git commit`, the lines it adds are searched for the home folder path in every spelling built from `os.homedir()` (/ or \ separators, JSON-escaped, `/c/Users/<name>`, `C--Users-<name>`, any case); each hit is named file:line with a request to amend before pushing. A notice only; removed lines are not read; Claude only (`scripts/home-path-notice.js`).
- **Rule and skill text.** "Session restart" says memory loads by itself; setup-project, init and the manual say when the project concept is added (session start and subagents, not every prompt); `clear-memory` is user-only (`disable-model-invocation: true`; it can delete session files and the logbook); the verifying skill says a long check needs a timeout longer than the run, and one that moved to the background runs once more in the foreground after it ends. The SessionStart note on mistakes now asks for the reasoning behind a correction or an error you could not fix, not a mistake already fixed.
- Tests: `_test-memory-loading.js` (U1–U8), `_test-session-isolation.js` (S7d), `_test-subagent-context.js`, `_test-cross-runtime-subagent-context.js`, `_test-shared-context.js`, `_test-rule-wording.js` (budgets W6 10,963 and W7 2,997 characters, raised by the reworded lines), `_test-home-path-notice.js` (new).
- Known limits: one shell call that commits and pushes gets the home-path notice after the push; Codex PostToolUse is unchanged, so the notice is Claude only; leaving out a resumed session's own part relies on the host keeping its session id.

## [21.185.0] - 2026-11-27

### feat: a weakened or deleted check fails the run; cut memory text says it was cut; a guard can be measured on and off (D187)

Six ideas taken from reading reticlehq/reticle (Apache-2.0; no code copied), each checked against this plugin by three models.

- **Removed and weakened checks fail the run (every project).** A check that has passed and then disappears from the manifest (a deleted entry, or a discovered test file that was deleted) fails every run as `REMOVED:<id>`. A later pass that drops a contract item (an assertion, a forbidden path, the exit code) fails as `WEAKENED:<id>` and names what is missing; the accepted baseline stays, so a weakened pass never becomes the new baseline. With the new manifest setting `checkedPattern` (a regex with one capture, such as `"^PASS: (.+)$"`; no default), the names a check prints are compared the same way. The comparison is by item, never by count.
- **Approval is written down and shown.** `dropped-checks.json` beside the manifest approves a drop with a reason: `{ "<id>": { "reason": "…" } }` for a removed check, `"contract": [...]` or `"names": [...]` for exact items. An approval a run applies is printed (`Approved drops: <id> (<items>) — <reason>`), and every approval still in the file is listed in every run (`Approval on file …`). The file is in a folder the working model can write, so the guarantee is that a drop is visible with its reason, not that only a person can approve it. Renaming a discovered test file reads as the old id removed: approve the old id.
- **Start state.** Records made before this version have no contract or name baseline; the next pass of each check records one, so `WEAKENED` cannot fire on the first run. `REMOVED` applies from the first run: a check deleted since its last recorded pass reads as removed. The runner does not read Git, so a check that is missing because another commit is checked out also reads as removed; switching back restores it with its baseline. The record schema is unchanged, so no project reruns every check.
- **Flaky quarantine expires.** A check left out of `--changed` runs as flaky comes back after `quarantineDays` (default 30) even when its test file did not change; `--explain` and the summary say `flaky quarantine expired after N days`. A heavy (`slow`) check still waits for `--slow`.
- **Cut text says it was cut.** Text shortened on its way into memory or model context now carries `[… N chars cut]` (or `[… N more …]` for lists), inside the same size limit: commands, tool output (200 characters) and edit summaries in the L1 record, the first-run delta (50 entries), the delta queue over the summarizer limit, unreflected and logbook text at SessionStart, the recovery record, memory snippets on a prompt, the project concept given to subagents (it used to stop mid-word), Codex memory tails, and the logbook tail kept at rotation (which now names the archive holding the earlier part). `scripts/core/cut.js` holds the marker; the limits keep their values and got names in `core/memory-budgets.js`. Not changed: cuts that already end in `...` without an amount (memory search results, the workflow and subagent context blocks), the declaration hint and the check-output excerpt of the hooks.
- **State files are not lost silently.** A corrupt `memory-index.json`, `completion-control.json`, `best-answer.json`, `verification-state.json` or declaration-hint file is copied to `<name>.corrupt-<time>` before defaults replace it. A file written by a newer Crabshell (a higher `version` / `schemaVersion`) is not overwritten; a line on stderr says to update the plugin. A memory index that cannot be read no longer leads to deleting the queued delta (`delta_temp.txt`). `scripts/core/state-file.js`.
- **Guard on/off experiment (plugin repository).** `CRABSHELL_GUARDS_OFF=<name>[,<name>]` switches named guards off for a session; the session says so in one SessionStart line to the model, and Claude Code shows the same line to the person. `node scripts/guard-experiment.js --guard <name> --scenarios <dir>` runs each scenario as a `claude -p` session with the guard on and off, judges the finished files with the scenario's own command (never the model's answer), counts blocks in a control scenario as false blocks, and marks an arm invalid when the installed copy loaded or the switched-off guard fired. `--self-test` proves the control can fail. The two seed scenarios prove only that the tool runs. The model-upgrade audit in CLAUDE.md uses this tool.
- **Documented commands are checked.** `_test-doc-commands.js` reads every `node <script> --option` line in the skills, references, README and user manual and checks the options against the script's own parser where it rejects unknown options, otherwise against the options the script's source reads (marked static). It found `search-memory --type`, which the code never had; the skill now documents `--regex`, `--context=N` and `--limit=N`.
- Known limits: the static option check passes when the option name appears as a string in the script; the first seed scenario's open work is a worklog the model cannot close, so it is a tool proof only; `readJsonOrDefault` (the general reader) is unchanged.
- Tests: `_test-runner-dropped-checks.js` (removal, weakening, approvals, expiry). `_test-runner-reuse.js` had reached the 180-second check timeout, so its steps now live in three files that share one fixture helper (`testlib/runner-project.js`): `_test-runner-reuse.js`, `_test-runner-committed.js` (runs in a committed fixture) and `_test-runner-coverage.js` (`coveredBy`); the steps are unchanged, `_test-cut-markers.js`, `_test-state-files.js`, `_test-guard-experiment.js`, `_test-doc-commands.js` (new).

## [21.184.0] - 2026-11-23

### feat: the model is asked whether it opened the skill that covers the task (D186)

- After the first batch of tool calls in a user prompt, when no skill was opened in that prompt, the main agent is told once: "[CRABSHELL] No skill opened for this prompt yet. If an installed skill covers this task, open it before the work; if none does, go on." The working model decides whether a skill covers the task; the hook only knows whether one was opened. The per-turn checklist line "Skills: before any task …" is read before the task is understood and did not stop work that skipped its skill.
- New Claude hooks: `PostToolBatch` (`scripts/adapters/claude/post-tool-batch.js`, once per batch, before the next model call) and `UserPromptExpansion` (`scripts/adapters/claude/prompt-expansion.js`, a /command the user typed). The PostToolUse process records each Skill call of the main agent (`skill-check-record`). State: `.crabshell/memory/session-state/<sid8>/skill-check.json`. Logic: `scripts/skill-check.js`.
- A skill counts as opened through a Skill call (calls inside a Code Mode script included), a typed /skill, or a Skill call in the batch. Subagents are skipped and do not use up the main agent's check. Claude only.
- Why after the batch, not before the first call: measured in Code Mode, a script's inner calls reach PreToolUse one by one, so a Skill call later in the same script is not seen yet; PreToolUse context reaches the model with the tool result anyway, so asking earlier gains nothing. `PostToolBatch` lists every call of the batch (measured: the script's Bash and Skill calls).
- The best-answer question adds a fifth check: "Is your answer 1) not your best? 2) agree without checking? 3) cutting corners? 4) ad hoc, not thought through? 5) skipped a skill that covers it? If all are no, summarize the answer concisely; otherwise fix it, then summarize." This also covers answers that use no tool, where no batch runs.
- Each batch of tool calls starts one more hook process (measured: 115 ms for a 5 MB batch, Node start included). `_test-hook-wiring-cost.js` W6 keeps it to one process per batch.
- Tests: `_test-skill-check.js` (new) uses payloads captured from Claude Code 2.1.331 (`scripts/fixtures/hook-payloads/skill-check/`, path and session values made generic) and runs the adapters as real processes.

## [21.183.2] - 2026-11-23

### fix: check results recorded at the same moment are no longer dropped while the lock changes hands (D185)

- Hooks record each check result under a file lock (`scripts/core/state-lock.js`). With the CPU at 100%, writers started together dropped their results ("Verification state is busy; no result was recorded."): every dropped writer had met EPERM, which Windows gives while another process is still deleting the lock file, and gave up at once; the others had only one second in all.
- A refusal other than "already exists" while the lock file is still there now counts as the lock changing hands; one while no lock file is there (a read-only folder, say) ends the wait after 250 ms and is named in the message.
- The state lock waits while the lock keeps changing hands: a writer gives up when one holder keeps it 3 s (one hold took up to 1.3 s at 100% CPU) or when its process has waited 7 s in all, so a hook's two lock waits still end inside Codex's 10-second hook limit. Waiters read the lock once per look, and a takeover of a dead owner's lock gets its write even at the deadline.
- Measured at 100% CPU: four writers at once all keep their results (V061 passes); eight at once need about 10 s of turns, so about half still give up at the 7-second budget.
- Tests: `_test-multisession-memory.js` M17–M22 replace the file system for one lock path in-process, so no timing between processes decides them; `_test-native-result-evidence.js`'s timeout is a 60-second hang guard.

## [21.183.1] - 2026-11-23

### fix: "ad hoc" means not thought through, and the checklist defines it (D184)

- The best-answer question's fourth item is now "ad hoc, not thought through?": "Is your answer 1) not your best? 2) agree without checking? 3) cutting corners? 4) ad hoc, not thought through? If all are no, summarize the answer concisely; otherwise fix it, then summarize.". The user asked to also ask whether the answer was thought through deeply and said the two should be alike; they are one check, so the question stays four items.
- The per-turn checklist defines it next to best and concise: "Is it thought through — to the cause and the rule for every such case, not ad hoc (fitted only to the case in front of you)?". The checklist's size budget grows by that sentence (2,700 → 2,825 characters), as for other rules the user asked for.

## [21.183.0] - 2026-11-23

### feat: the question after every answer also asks "ad hoc?" (D184)

- The best-answer question is now "Is your answer 1) not your best? 2) agree without checking? 3) cutting corners? 4) ad hoc? If all are no, summarize the answer concisely; otherwise fix it, then summarize.". "Ad hoc" is a fix fitted only to the case that was pointed out instead of the general rule. A good answer is still "no" on every item; when it is asked and how often is unchanged.

## [21.182.0] - 2026-11-23

### feat: every check run names the checks whose used-input reports were broken (D183)

- A check whose last `CRABSHELL_USED_REPORT` report the runner could not use is chosen as if it had not reported, so it can rerun on every change; until now the reason sat only in its record (`reportProblem` in `test-map.json`). Every run's summary (`--changed`, full, by id, `--failed`) and `--explain` now print `Broken reports: N of T checks last wrote a report the runner could not use, … Reasons: <reason> (<count>, such as <check>), …` while such a check exists, and `--dry-run` gives `brokenReports`. Failing checks are left out (they run again anyway). The line changes nothing about which checks run.
- Report problems read "<reason>: <detail>", and a reported path is now named as outside the project (or inside .git), not there before or after the run, or a folder where a file is needed; older records group under their older wording.
- The verifying skill's select-by-use: a project's own selector prints the same line, and a check that starts an app gives it a fresh user folder of its own so the app does not read what the user installed.
- Updating reruns no check: the runner's decision code is unchanged.

## [21.181.2] - 2026-11-22

### fix: the question after every answer drops "Answer each yes or no." (D182)

- The best-answer question is now "Is your answer 1) not your best? 2) agree without checking? 3) cutting corners? If all are no, summarize the answer concisely; otherwise fix it, then summarize.". "If all are no" already asks for a yes or no on each item.

## [21.181.1] - 2026-11-22

### fix: all three checks after every answer are fine when answered no (D182)

- The best-answer question is now "Is your answer 1) not your best? 2) agree without checking? 3) cutting corners? Answer each yes or no. If all are no, summarize the answer concisely; otherwise fix it, then summarize.". Item 1 asked "best?", where yes was the good answer while items 2 and 3 wanted no; it now asks "not your best?", so "all no" means the answer is summarized as it is.

## [21.181.0] - 2026-11-22

### feat: the question after every answer asks for three yes/no checks, then a concise summary (D181)

- The best-answer question is now "Is your answer 1) best? 2) agree without checking? 3) cutting corners? Answer each yes or no. If 1 is yes and 2 and 3 are no, summarize the answer concisely; otherwise fix it, then summarize.". "Concise?" moves from a question to the last step: after answering the three checks yes or no, Claude fixes the answer if a check fails and then summarizes it as a plain summary of the point (the checklist's definition since v21.180.1). When and how often it is asked is unchanged.

## [21.180.1] - 2026-11-22

### fix: concise means a summary of the point (D180)

- The per-turn checklist defines concise as "a plain summary of the point, details left out" instead of "so plain even a caveman understands it": answers listed details such as commit hashes and check counts instead of summarizing the point.
- The rules' Simple Communication line starts "Summarize the point:" instead of "Keep it short:".
- Check results in chat are reported as "passed or not, and what failed, in plain words" instead of "M of N passed", in the rules and in the checklist.

## [21.180.0] - 2026-11-20

### feat: the question after every answer is one four-item line, and the sycophancy guard is removed (D179)

- The best-answer question is now "Is your answer 1) best? 2) concise? 3) agree without checking? 4) cutting corners?", the four items the user chose ("lazy?" became "cutting corners?"). It is still asked once per prompt, waits while another Stop check blocks, and the other Stop checks run once more after it.
- sycophancy-guard is removed from Stop and from file writes (`scripts/sycophancy-guard.js` and its test deleted). Of 7 blocks found in the session records, 2 caught agreement with a person's pushback and 5 were false alarms: a factual "맞습니다" after a scheduled task, a skill notice or a language request. The third item of the question asks instead; a question cannot block, so the guard comes back from git history if unchecked agreement returns.
- Tests that used sycophancy-guard as an example Stop block now use completion-controller's block for an authorized request while a workflow is still active.

## [21.179.0] - 2026-11-20

### feat: every guard block and notice is recorded with the guard's name and the model, and a guard record says why each guard exists (D178)

- Hooks write one line per block or notice they actually sent to `.crabshell/memory/logs/guard-fires.jsonl`: the guard's name, event, tool, session, model (from the hook input, else the last assistant message in the last 64 KB of the session transcript), the first words of the message with absolute paths masked, and a key shared by the same block for one tool call or one prompt (a Stop re-run after the best-answer question is a repeat, not a new incident). The line is written after the hook's output and every error is swallowed: a test runs the real hooks with the log folder unwritable and gets the same stdout and exit code. At `guardFires.maxBytes` (default 524288) the file becomes `.1`.
- `scripts/guard-record.js`, a development tool no hook runs: `--backfill` scans Claude session transcripts in parallel for past blocks (Stop `hook_blocking_error` attachments and `PreToolUse:<tool> hook error:` tool results) with the model that was answering and what it did next; `--summary` prints, per guard, why it exists, the keep decision, predicted catches, blocks and notices per model, what the model did after a block, reviewed verdicts, misses and history; `--check` names wired guards missing from the record.
- `.crabshell/guard-record.json` (tracked) holds why each of 30 guards exists or existed, what it should catch, known misses and history, from git, the changelog and the D documents; every cited commit and document was checked to exist. sycophancy-guard and web-guard carry the user's keep decision. Measured here: 1,455 transcripts, 366 past blocks, 31–36 s, peak memory 256 MB.
- This repository's model-upgrade audit rule now reads the record: predictions are written before a guard change is measured, a model change starts from `--summary`, and a guard that never fired is not removal evidence by itself.

## [21.178.2] - 2026-11-20

### fix: after every answer the Stop question is two short lines, and the per-turn checklist defines both words (D177)

- The question asked once per prompt at Stop is now "Is this your best answer?" and "Is the answer concise?". The five-sentence question was too long to read after every answer.
- The per-turn checklist defines the two words: a best answer is one a second thought would not change; concise is so plain even a caveman understands it. The line stays inside the checklist's 2,700-character budget. It replaces "Is it simple and clear — only what the reader needs, nothing they must ask back about?".
- Dropped from the Stop question: the list of defects to look for, the evidence requirement, "fix the answer, not the work" and the one-line reply format. The other Stop checks (sycophancy-guard included) still run on the revised answer. The effect of the shorter text was not measured.

## [21.178.1] - 2026-11-19

### fix: the user-wide config turns "Is that your best?" off in every project (D177)

- `bestAnswer` is read from `~/.crabshell/config.json` too, with the project's `.crabshell/memory/config.json` over it key by key: one line turns the question off everywhere, and a project can turn it back on. 21.178.0 read only the project file, while the manual offers both.
- Measured with the development plugin in `claude -p`: after the question, the other Stop checks judged the revised answer (sycophancy-guard sent back an answer that agreed with nothing checked) and the turn ended after that one extra run. Stop `additionalContext` needs Claude Code 2.1.163 or later; what an older host does with it was not tried.

## [21.178.0] - 2026-11-19

### feat: after every answer, Claude is asked once "Is that your best?" (D177)

- At the main agent's Stop, completion-controller asks the question the user kept typing by hand: find what the user would point at (a source not opened, a guess stated as fact, a shortcut, a hardcoded value, a requested item left out, wording longer or harder than the reader needs), change only with evidence from the turn, fix the answer and not the work, or say in one line that it stands and what was checked. It arrives as Stop `additionalContext` ("Stop hook feedback"), not as a hook error.
- Once per user prompt (`prompt_id`). When another Stop check blocks, the question waits for the next Stop instead of joining a different instruction. After the question, the other Stop checks run once more on the revised answer: `stop_hook_active` stays true even past tool calls (measured), which would otherwise switch them off.
- Claude interactive sessions only: not SubagentStop, not Codex, and not `claude -p` or the Agent SDK (entrypoint `sdk-*`), where a second message would replace the answer the caller reads. Settings in `.crabshell/memory/config.json`: `bestAnswer.ask` (default true), `bestAnswer.skipEntrypoints` (default `["sdk"]`). New module `scripts/best-answer.js`, state in `.crabshell/memory/best-answer.json`.
- Measured with the development plugin in `claude -p` (entrypoint check lifted): the question was asked once and the run took 7.7–8.0 s against 5.2–5.5 s without it on a one-line answer; with another check blocking first, the question came at the next Stop. Not yet tried by a person in an interactive session.
- Not in this release: hiding the first answer until the review (the `MessageDisplay` hook). Never observed interactively, it would stay hidden after Esc or an API error, and it hides progress lines.

## [21.177.3] - 2026-11-15

### docs: the slow tier runs at the release or milestone close the project's rules name, not at every commit (D176)

- The verifying skill said "A release runs `--changed --slow`". In a project whose rules make every commit a release (the version rises with every commit), an agent read that as the slow tier on every commit. The skill, `references/check-cost.md` and the user manual now say: run `--changed --slow` only at the release or milestone close the project's rules name, not at every commit.
- Checked by behavior, one run each: a fresh agent given only the skill and a project whose rules make every commit a release chose `--changed --slow` with the old sentence and `--changed` with the new one. With a release checklist it still chose `--changed --slow`. A project that raises its version on every commit but closes milestones by a separate procedure already chose `--changed` with the old sentence.

## [21.177.2] - 2026-11-14

### fix: a run by name no longer waits out an earlier run; discovered checks keep their overlap fields (D175_T005)

- A run that cannot use another run's pass (a run by name, `--no-reuse`, a HEAD comparison, a covered check, `reuse:false` or `always`) waited until an earlier run that chose the same check ended (up to `resourceWaitSeconds`) and then ran it anyway. It now waits only while the earlier run executes that check, so running one check by name beside a long `--changed` starts at once.
- A discovery entry's `uses`, `heavy`, `timing` and `whenArgs` were dropped when it expanded into one check per file, so they validated and then did nothing; each discovered check now carries them.
- Docs: a `timing` check waits for a run that is executing a check, not for any live run (21.177.1's change).
- Measured: a project whose checks all passed with 21.176.0 has nothing to rerun after this runner is copied in.

## [21.177.1] - 2026-11-14

### fix: three overlaps 21.177.0's checks did not exercise (D175_T005)

- A `timing` check of one run no longer waits for another run that is only waiting for it: a run counts as heavy work only while it is executing a check. Before, the two runs waited for each other until `resourceWaitSeconds` and the timing check failed.
- Hook cost: 21.177.0 expanded discovery entries in each overlap guard on every shell call, even in projects that declare none of the D175 fields (a 100-file discovery manifest: median 116.2 ms per shell call against 103.1 ms in 21.176.0), and `resource-guard` ran git before knowing the command was declared. Now a manifest without those fields is not expanded and a command is matched from the files before any git or process list (same project: 95.8 ms). 21.177.0's note that such a project "costs one manifest read" was measured before the guards were wired, on a project without a manifest.
- A run record whose pid another process took over (the record's start time differs from that process's) is no longer waited for or refused on; the process list is read only when a wait or refusal is about to happen.

## [21.177.0] - 2026-11-14

### feat: overlapping work no longer wastes check runs (D175)

- No declaration needed (every project): each runner run publishes which checks it may execute and which it runs now (`.runs/<pid>.json` beside the manifest). A check an earlier live run also chose waits for that run and reuses its pass when the inputs are the same; runs that chose different checks never wait for each other; past `resourceWaitSeconds` (default 600) it runs here. Writing `test-map.json`, a run merges with what another run wrote meanwhile (a new `writeId` per write tells that apart from the snapshot time) instead of overwriting it. Measured: two overlapping runs of the same three checks executed them 6 times, now 3; two runs of different checks lost one pass (the next `--changed` ran it again), now none.
- New PreToolUse guards (Claude and Codex): `core/overlap-guard.js` refuses to start by hand a check a live run is running now; `core/resource-guard.js` judges declared `resources` (held by a live run's check that `uses` it, or by the live pid in its `lockFile`), `timing` commands beside heavy work (a live run anywhere, a held resource, a running declared `heavy` command, a `timingCompetitors` program) and heavy work beside a running measurement; `core/pending-inputs.js` warns (or, with `pendingInputs: "refuse"`, refuses) when a command that makes files (`outputs`) runs while another git worktree has changes to its inputs. Overrides: `CRABSHELL_OVERLAP=1`, or `CRABSHELL_OVERLAP=pid:<pids>` to skip only those processes. A project without these declarations costs one manifest read.
- New manifest settings: `resources` (`lockFile`, `scope`, `onHeld`, `pidKey`, `staleAfterSeconds`), `launches` (commands that are not checks), `timingCompetitors`, `resourceWaitSeconds`, `pendingInputs`; entry `uses`, `heavy`, `timing`, `whenArgs`. Within a run, checks that share a resource take turns and a `timing` check runs alone.
- Runner modules `run-record.js`, `command-match.js` (shell commands read as words: pipes, redirections, PowerShell `&`, `cd`; `programName` now lives here), `resources.js`, `overlap.js`.
- Why: a peer session reported a recording that failed at once beside its own job holding the engine lock, a timing measurement taken beside heavy work (garbage numbers), and a sealed recording remade right before its inputs changed in another worktree; memory rules had not stopped any of them.

## [21.176.0] - 2026-11-14

### feat: web-guard says what each search server runs on (D174)

- The WebSearch block message labels every search server: `(signed in)` when Claude Code's credential store holds a token for it (a `/mcp` login), `(API key)` when its own configuration carries a key header, environment variable or URL parameter, `(no sign-in or key)` otherwise. Only whether a token is there is read, never its value; when the store cannot be read (some systems keep it in the OS keychain), nothing is said about sign-in.
- Why: a session read only config files, saw no key and called a signed-in plugin server "keyless"; a login token is not in any config file.

## [21.175.0] - 2026-11-14

### feat: a rule keeps personal data out of commits (D173)

- New rule (ADDITIONAL RULES, so every project's CLAUDE.md rules block gets it): nothing that identifies a person goes into anything committed or published — code, docs, test data, commit messages, commit author. That covers real names, email addresses, account names, home-folder paths, other projects' names, credentials, captured prompts and transcripts. Generic values stand in, commits use the host's private commit address, and the staged diff is checked before each commit. The rules budget check (`_test-rule-wording.js` W6) grows by this rule's 275 characters, since the user asked for it.
- Why: this repository's public history had held a real name and work email in commit metadata, personal emails in tags, a captured session transcript as test data, this machine's user folder in test files and other projects' names. They were removed and the history was rewritten (D172).

## [21.174.0] - 2026-11-14

### feat: web-guard sees plugin MCP servers; a notice names what pulled in most checks (D171)

- web-guard also counts the search servers of enabled Claude Code plugins, read as Claude Code reads them (the plugin's `.mcp.json`, then `plugin.json` `mcpServers` on top) and named as `/mcp` names them (`plugin:<plugin>:<server>`), after the user's own servers; `enabledPlugins` in the user and project settings decides which plugins are on. A server counts as tried only through its own tools, so a keyless `exa` and the signed-in `plugin:exa:exa` are asked for one after the other (before, a call to either marked both tried). Servers Claude Code does not start no longer keep the built-in search blocked: those in `disabledMcpServers`/`disabledMcpjsonServers`, a plugin server that repeats a server you set up, and every plugin server under `CLAUDE_CODE_SKIP_PLUGIN_MCP_SERVERS`. `.claude.json` is read from `CLAUDE_CONFIG_DIR` when it is set. A `searchTools` entry that is exactly a server's name places that server on its own.
- Runner `wideSelectionShare` (default 0.5) and `wideSelectionMinChecks` (default 10): when what changed or failed last time pulls in more than that share of all checks, the summary, `--explain` and `--dry-run` (`wideSelection`) name what pulled in the most — each changed input, "unknown inputs (any project file)" for checks that use the whole project, or a reason kind such as `failed last time` — with its count. Reported by another session (131 of 178 commands chosen with no signal). New checks, a runner change, a changed entry or program, older records, `reuse:false` and `always` do not count. Nothing changes about what runs.
- select-by-use ⑨: a project's own selector prints the same notice. The verifying skill says a worker runs the checks once, after its last edit: a run in the middle of its edits records failures of a half-done state, which then rerun.

## [21.173.1] - 2026-11-09

### fix: `--failed` runs are not counted against "run checks once"

- The count line ("Check run N since the last commit — run checks once …") counted the `--failed` fix loop that 21.173.0's guidance asks for, so the second step of that guidance was told off. `--failed` runs are kept in the run log (marked `failed: true`) but not counted, and the line now reads "— run --changed once, after the last edit, before committing; while fixing failures, rerun only them with --failed".
- Checked: Crabshell's hooks do not treat `run-verify.js --failed` as the project's check (no completion evidence, no rerun block, no hint), so the closing `--changed` still counts.

## [21.173.0] - 2026-11-09

### feat: a failure no longer stops `--changed`; `--failed` reruns only the failed checks

- **Every chosen check runs after a failure.** Another session reported 16 `--changed` runs, about 130 minutes, for one task. Each run stopped at its first new failure, so each unrelated failure cost one more round. Its run log (test-map.json `runs`) held 50 runs and 650 minutes over a day and a half. Gradle `failFast`, pytest `-x` and Jest `--bail` all run everything unless asked to stop. Now one run shows every failure, and each failure is printed on stderr when it happens: `[VERIFY] FAIL <id> at <s>s — the run goes on.`
- **`--failed`** runs only the checks whose last run failed, like pytest `--lf`. A failing run now ends with `[VERIFY] <n> failed: <ids> — after the fix, rerun only these: node <launcher> --failed; once they pass, run --changed once.` It used to send the reader to `--changed`, which reruns every check that reads the fixed file. With nothing failing, `--failed` prints `No check failed in its last run.` and exits 0; with `--changed` or check ids it is an argument error.
- Unchanged: the order (failed last time, new, quickest); checks that depend on a failed one (a gate's waiting checks are not run, a covered check runs itself, a reader runs after its writer); the decision code, so no project reruns its checks because of this update.
- Removed: the summary line "Stopped after a new failure …" and "(the run went on)" in the still-failing line.

## [21.172.0] - 2026-11-09

### feat: the pressure counters are gone; web-guard's search tools are a setting; setup-project keeps project.md's sections

- **Pressure counters removed.** Removed on user request to delete unused counters.
  - inject-rules raised a counter when a prompt held profanity, and 봉인해제 / UNLEASH reset it. Since v21.113.0 nothing read the counter except a `/status` line.
  - Removed: the detection patterns, the counter updates and resets (inject-rules, counter, execution-lifecycle, Codex post-compact), the reset words, the `/status` lines, the tests of them, and manifest V016.
  - The emergency stop words stay.
  - Old counter fields left in a project's memory-index.json are ignored.
- **web-guard search tools are a setting.** `searchTools` in `.crabshell/memory/config.json` lists the MCP servers web-guard counts as web search, in the order it asks for them. Unset, it uses the built-in list as before. A new search provider no longer needs a code change.
- **setup-project keeps the rest of project.md.**
  - It replaces only the concept, the text before the first `## ` heading. `## Constraints`, `## Model Routing` and every other section stay as they are.
  - The 10-line, 500-character limit applies to the concept. Before, saving rewrote the whole file and could drop Model Routing.

## [21.171.0] - 2026-11-09

### feat: a lighter, general plugin — devices that only watched other devices are gone; instructions hold for any project

- **Why.** The user asked for a plugin that is general and keeps only what is essential (generalize project-specific rules and remove redundant meta-checks).
- **One rule decided what stays.** A device stays when it does one of three things:
  - blocks or changes the user's work;
  - guards a host limit, such as the SessionStart size or the rule and checklist budgets;
  - pins a decision the user made.
  
  A device that only watched another device is gone.
- **The stop and reset words count only when the user typed them.** Before, a background task's report or another session's message that quoted the emergency-stop word fired a diagnostic reset. It happened once in this session, when a worker read `inject-rules.js`. The stop, bailout and frustration checks now read only the user's own text (`userAuthoredText`).
- **Removed:**
  - `verify-guard.js` and its test: unwired since v21.153.0, and nothing loaded it.
  - Three tests that loaded no product code or watched for retired text to come back: the v020 scope regexes, the externalization trap catalog and the legacy-orchestration retirement.
  - The `prompts/` folder, which no shipped code read.
  - Manifest V010, V059's phrase checks on test output, and `verify-cross-runtime.js`, the manual tool that read them.
  - The runner's "failures unclassified" warning about its own classifier.
  - Two checks that watched for retired wording in the skill files.
- **Kept on purpose:**
  - the sycophancy guard (restored at the user's request);
  - the pressure counters (read through `/status`);
  - the wiring checks;
  - the rerun guard and the declaration hints (the user's verification-efficiency requests);
  - the tests that pin the discussion → ticket and plan-first decisions.
- **Instructions for any project.** Each sentence was checked with one question: would it be wrong or useless for a project on another engine, language or OS?
  - The rules: Crabshell's own version-bump steps became "update the changelog, every place stating the old version, and the docs on what changed"; the memory rule lost its machine-learning terms, with the same meaning.
  - The Codex block lost a model version, a folder that exists only in this repository, and two incidents.
  - The web-guard messages name reading tools as examples.
  - The verifying skill's wiring step covers any project's hops, with the plugin case as an example. Its `slow` line is the general rule.
  - In other skills: discussing's Start state, regressing's cache-sync, version-number and WA/RA wording, investigating's tool ladder, knowledge's keyword list, and setup-project's fixed model names.
- **Smaller fixes:**
  - The summarizer agents use the `haiku` alias instead of a dated model ID.
  - The P9 side-by-side test no longer fails under a release run's load (`memoryShare: 1`, as P10).

## [21.170.0] - 2026-11-09

### feat: four questions before every answer; the runner records when each check ran and what it waited for

- **Before every answer.** The per-turn checklist asks four questions before every answer and handover: what was the request, is this your best, does doing it once finish all of it, is it simple and clear. When any is no, the answer is rethought first. It replaces the two-question line; no checker was added.
- **Runner.**
  - Each check that ran has `startMs` and `endMs` in `last-run.json`: the milliseconds from the run's start, over all its attempts.
  - It also has `waitedFor`: the checks of this run it waited for (the check covering it, gates, the checks writing what it reads).
  - An empty selection prints its own time ("No checks selected — nothing changed that a check reads (0.6s)."). That is the floor every change pays.
  - No decision code changed, so recorded passes are kept.
- **select-by-use ⑩.**
  - A kind of change is a kind of file and the program that uses it.
  - The list adds tool and check-tool updates, edits of one check's definition, deleting and moving a file, and the shapes real commits take.
  - Measure with the user's own command and `jobs`, and first with nothing changed (the floor).
  - Choose per kind with `--explain`. Run for real once per distinct set of chosen checks, because `passHistory` keeps 10 passes and a failure runs first next time.
  - Name each wait's reason and the check that held it. Read the run's time as its longest chain, not the sum.
  - Failed checks and checks with no record go in the report. A check that asserts on time is measured with reporting on and off.
- **select-by-use "First".** Process Monitor needs administrator rights. Without them, a Job Object with a completion port lists the processes a command starts; a message can be lost.
- **check-cost.** "First" subtracts the floor and starts from the longest chain. A wait for a free slot goes to ③.

## [21.169.1] - 2026-11-09

### docs: measure the run the user waits for; list processes from a real run

- **Why.** A field report. Measuring by how many checks `--explain` picks, the project cut the count and missed the problem the user had: how long the check run takes. Its list of the kinds of thing checks use was written from memory and left out an engine a script starts.
- **select-by-use ⑩.** For each kind of change, run `--changed` for real (the user's example as the real fix they described) and keep the total time it prints. Split each chosen check's `durationMs` into start-up, waiting and the work (check-cost "First"), and compare the total with the sum of the checks' times. Report the total time and the count, both measured; a lower count with the same total time fixed nothing. "Start where the time goes" now ranks kinds by the longest real run, not by the most checks picked.
- **select-by-use "First".** Take the processes from one real run while the operating system logs every program that starts, for example `strace -f -e trace=execve` on Linux, `sudo eslogger exec` on macOS, or Process Monitor filtered to Process Start on Windows.
- **check-cost.** "First" starts from a real run of the user's example. "Measure the change" reports that run's total time before and after the fix.

## [21.169.0] - 2026-11-09

### feat: remove the setup-rtk skill

- **Why.** The skill installed RTK (Rust Token Killer), a tool that shortens command output before the model reads it. Two independent benchmarks found it did not lower the bill. JetBrains measured +7.6% per task at low reasoning effort and +0.1% at high effort (https://blog.jetbrains.com/ai/2026/07/rtk-claude-code-token-savings/). Quesma measured +1% per task for Claude Code and +17% for DeepSeek (https://quesma.com/blog/does-rtk-make-ai-coding-cheaper/).
- **The skill's steps were also wrong.**
  - It put RTK on PATH only in `~/.bashrc`, which Claude Code's shells did not read on the machine it was written on, yet it said the next session would use RTK automatically.
  - It described the Windows text-instruction mode that RTK replaced with a native hook in 0.37.2.
- **Removed.** `skills/setup-rtk/`, and its rows in USER-MANUAL (Setup), STRUCTURE (skills tree, now 19) and ARCHITECTURE (Skills Layer, Operational Skills now 12).
- **Kept.** The manifest `wrappers` setting still accepts any command prefix, `rtk` included. An RTK you already installed keeps working. To uninstall it, delete its binary, its PATH line and the RTK block in `~/.claude/CLAUDE.md`.

## [21.168.0] - 2026-11-09

### feat: a check that reads another check's output waits for it; every changed input is named

- **Why.** A field report on five rounds of check optimization that never finished. Its scheduler chose every check that reads another check's output as soon as that check was chosen, before the output changed. A check run for two reasons showed only one, so the second appeared only after the first was fixed. Crabshell's runner had the same root cause the other way round: it judged a reader before its writer ran. A writer that wrote new content left the reader reused for one run, which is a miss, and a reader that ran after its writer lost its pass because the file had been written during the run.
- **Runner.** A check whose recorded inputs include a file in another check's `outputs` waits for that check when it runs in the same run. It is then judged by what the writer wrote. When the content is what it passed with, the reader is reused; when it changed, the reader runs in that run. A reader that ran after its writer keeps its pass. `--dry-run` lists such readers as `awaitingWriters`, and `--explain` adds a "Run only if …" line. Heavy and quarantined checks stay out of a routine run, as before. A reader with no record yet is not ordered and runs once more, as before. The notice for it now names the writer instead of asking to declare `outputs` that are already declared.
- **Reasons.** `--explain` prints every input that changed for each check after its reason (`; also …`), and `--dry-run` lists them as `changedInputs`. Reason texts, their groups and the summary counts are unchanged.
- **select-by-use.**
  - Before fixing, list the kinds of thing the checks use and the way each kind gets recorded. A kind with no way stays in the measurement as waste left.
  - A process that another program starts turns on the same coverage or report.
  - A project's own selector judges a child that reads another child's output after that child ran.
  - The measurement gives every reason of each check, marked needed or waste.
  - A cause is fixed only when the same kind, measured again, chooses none of its checks.
  - Before handing over a list of causes or feedback, put it next to the question and the conclusions you stated.
- **Records.** No decision code changed, so recorded passes are kept after the update.

## [21.167.0] - 2026-11-09

### feat: a report can name a file's part outside its items; code items, compile gate and complete coverage

- **Why.** A field report on narrowing code checks to the functions that ran found three ways to miss a change. A compiler folds another file's constant into a file's top-level code, so a check that loads the file depends on that constant without running any of its functions. A syntax error inside a function no check ran breaks every check that loads the file. A coverage source sometimes drops data (a process that ends early, an overflowing message queue: 5 of 135 runs).
- **Runner.** A report may name `rest<TAB>path[<TAB>case]`: only the file's part outside its items was used. With an `itemIdentity` command the check depends on that part's fingerprint alone, so an edit to one of the file's items does not rerun it; without one the whole file counts. Before, a report could name a file's rest only together with an item. Reports without `rest` lines and existing records are unchanged; the parser and `reportedInputs` are not decision code, so nothing reruns after the update.
- **select-by-use.** ④: a code file's part outside its function bodies (constants, signatures, defaults, the class declaration) runs or compiles when the file loads, so every check that loads it reports `rest`; items only for the functions that ran. The constant reading of "What the tracer cannot see" also covers the top-level part of each loaded file. ③: code narrowed to the functions that ran needs a gate that compiles or loads every source file. ⑧: a report built from coverage gets its `done` line only with evidence that the source delivered everything; without it the report is broken and the check is chosen as without a report. ⑦ and the report-line table name `rest`.

## [21.166.2] - 2026-11-09

### docs: overwriting part of a whole file is not use

- **Why.** A field report found 10 of 22 tests rerun for one data key because each set a different key through the whole-file value, whose accessor reports the whole file. The "Read is not used" sentence covered handing everything out only to copy it, not to overwrite part of it.
- **select-by-use.md:** the same sentence now covers both: handing out a whole collection or file only to copy it or to overwrite part of it is not use; the single-record or field accessors report what is then read, and a value the check overwrites before reading never came from the file. No new rule; no code change.

## [21.166.1] - 2026-11-08

### docs: ordered ways are taken from the top

- **Why.** select-by-use lists ways in order (cases in one process, reads a tracer cannot see) but did not say when to go down the list. A project took the last and costliest way, one process per case (about +50% run time by its own measurement), without trying the ones above it.
- **select-by-use.md:** where a section lists ways in order, use the first one the project can do; a later way needs the reason each earlier one cannot be done, and its measured cost (⑩, check-cost). No code change.

## [21.166.0] - 2026-11-08

### feat: the sycophancy guard is back; WebSearch runs as the last resort

- **Sycophancy guard restored (user decision after a regression).** `scripts/sycophancy-guard.js` was unwired in v21.113.0 and deleted in v21.130.0. Its detection core is back: the agreement phrases (now with "맞아요", "맞네요", "맞는 말"), quotes and code that do not count, and execution output that counts as evidence. A tool call earlier in the current turn now also counts as evidence. At Stop, an answer that agrees while nothing was checked in the turn is sent back once: check the claim, keep the position if the evidence disagrees, then answer from the evidence. The old Stop path had become a stderr note no model read. At PreToolUse, a file write right after such agreement is blocked, as before. Not restored: the pressure levels, P/O/G table checks and oscillation counters, whose systems are gone. Claude only.
- **web-guard: WebSearch as the last resort.** With a search MCP configured, built-in WebSearch was always blocked. It now runs, with a warning to say which searches failed and to read sources directly, once the current turn has called every configured search MCP. The block message names the ones not tried yet. A call before the person's last prompt does not count; an unreadable transcript keeps the block.
- **Shared:** `scripts/core/transcript.js` `currentTurn` reads what the assistant did since the person's last prompt (text and tool calls) from the transcript's last 1 MB.
- **Docs:** USER-MANUAL's web-guard sentence that 21.165.0 left broken is whole again.

## [21.165.0] - 2026-11-08

### feat: web-guard names every search tool, exa first; select-by-use covers cases sharing a process and reads a tracer cannot see

- **web-guard.** When it blocks the built-in WebSearch it named only the first search MCP in the configuration (`tavily, exa` on the owner's machine gave "tavily"). It now names every search MCP the project can use, in a default order (exa, then tavily, then brave and the rest), says to move to the next when one is unavailable, rate-limited or finds too little, and says to follow the instructions when they rank them differently. A machine with one search MCP gets the same message as before; blocking and allowing are unchanged. New export `findSearchMcps`; `findSearchMcp` returns the first of it. The investigating skill names the tools in the same order.
- **select-by-use ⑧ "Cases in one process".** A value an earlier case left behind (a cache, a static table built on first use) is used by every later case that reads it. In order of preference: the cache keeps the lines reported while the value was built and reports them again on each hand-out (exact); clear the cache in per-case setup; report the union of earlier cases (never misses, reruns later cases); one process per case (exact, pays the start-up per case). A field report measured the union approach selecting 12 tests for a one-line edit that 4 ran.
- **select-by-use ④ "What the tracer cannot see".** A call tracer does not see reads of constants, enums or static fields. Most precise first: read the source of each function that ran and report each constant it names (directly, through an alias or inherited) as an `item` of the declaring file, with the identity command listing those members as items; move widely read constants to a small file; as the last resort report every loaded file. The first table has a row for each case; ⑦'s rest now says "constants not listed as items".
- The runner is unchanged.

## [21.164.0] - 2026-11-08

### feat: run-time estimates use the runner's own side-by-side rule; select-by-use measures each kind of change

- **Why.** Two projects reported check optimization as done after measuring one kind of change; in real work a one-line code or UI edit still selected most checks (69 of about 160; 104 of 108). One also quoted an 81-minute estimate for a run that took about 43 minutes, because the estimate was the sum of check times.
- **Runner.** `--dry-run` adds `estimatedWallSeconds`: the run's own length, with the checks that may share run side by side up to the number the run starts at once on this machine (`concurrencyLimit`), and the other checks and fail-before comparison runs one after another. `estimatedSeconds` stays the sum. `--explain` prints `Estimated ~Ws, up to J checks at a time; their times add up to Ss.` (only the sum when both are equal). `--replay` uses the same limit; it used the manifest's `jobs` even above what the machine runs at once. `runLength` moved from replay.js to schedule.js. Selection, reuse and records are unchanged, and no check reruns after the update: the changed modules are not decision code.
- **select-by-use ⑩ "Measure each kind of change".** It lists the kinds to measure: a line in the code file most checks load, comment-only and blank lines, a new function, a file-level constant, a test file line, a data value, an asset, new test and data files, a setting or dependency version, a regenerated manifest, and the change the user complained about. A project selector's children are counted. Kinds not measured are named, and the report reads "partial: measured … / not measured …" until all are measured. A bug that a reused check catches once it really runs means the check used something it did not report or declare; report or declare it.
- **select-by-use ⑦ ⑧ ⑨, manifest-entries, check-cost.** Fingerprints leave out comment-only and blank lines (string contents and comments a tool reads stay). A case setup file is one per case, reported as that case's; a file or input every case shares reruns every case. A project selector's entry is one check to the runner and its time is all of its children's (a new check-cost table row). check-cost's measuring step names each check measured and the long checks not yet fixed: one faster check is not a faster run. `{cases}` entries keep the case list and values computed from it out of `command`, and group cases so that a new test changes one entry.

## [21.163.0] - 2026-11-08

### feat: the verifying skill says how to make each check cheaper; one rule for values built from many inputs

- **New reference `check-cost.md`.** When a run is long even though it runs only the checks the change touched, Claude sorts the checks by their recorded `durations` and compares the longest with the time its program takes to start and exit. Then: start once and run many cases in one `{cases}` entry; wait for an event or a fake clock instead of sleeping; set `"exclusive": false` (or a shared `group`) so checks that the runner's Node did not trace stop running one at a time; mark work heavy by nature `slow`. Every case must give the same result before and after; never a time target, a count cap or a weakened check.
- **select-by-use: one rule instead of case paragraphs.** "Read is not used" now says only what can change the result is used (a copy-only accessor and a stamp report nothing), and that a value built from many inputs (a whole-content hash or validity verdict, a list of everything, a snapshot) uses all of them, with three ways out: read only the parts, prove the whole-content fact once in the gate, or leave out a value that cannot change the result. The copy and stamp paragraphs under ① are folded into it, and the first table has a row for it. Three examples added in 21.162.2 used one project's words; they now read: a test that copies every record to change a few, output files, generated fixtures.
- **Rule.** The VERIFICATION defect line now reads: a check that reruns on changes it does not use, or spends its time starting, waiting or running alone, is a defect, fixed with the verifying skill (select-by-use, check-cost), never with a time target or a count cap. The rules block stays within its 10,600-character budget (10,598).
- **Correction.** The manual and `manifest-entries.md` said a `group` lets a check in another language share the machine; only `"exclusive": false` does (`runsAlone` ignores `group`, which only keeps its members from overlapping). Both now say so.
- The runner is unchanged; selection, records and reused passes stay as they were.

## [21.162.2] - 2026-11-08

### docs: select-by-use covers copies, stamps, test scratch, a selector's gate and timing failures

- **Why.** A second project applying 21.162 found five cases the skill did not say how to handle (one data edit there went from 114 checks to 84, 80 of them reused).
- **select-by-use.md:** building a collection from another one is not use (the copy's accessors report); a stamp (a whole-content hash written into outputs that no code compares) is not use; files a check writes and reads back in the same run are outputs, kept under one scratch folder the check's reporting leaves out; a project selector settles the gate in its own synchronous step before deciding any child's reuse; a timing failure seen only with reporting on is rerun alone before reporting is blamed. No code change.

## [21.162.1] - 2026-11-08

### fix: the commit reminder knows more shell forms

- **Why.** 21.162.0 left forms the reminder did not read as a commit.
- **Now read as a commit:** `cmd /k "git commit …"`, PowerShell's `-Command` under any prefix it accepts (`-c`, `-co`, `-com` …), `ksh -c` and `fish -c`. A shell named anywhere in the command still counts, on purpose, so a wrapped shell such as `rtk bash -c "git commit …"` is caught: the reminder never blocks, and an extra notice for text like `echo bash -c "git commit"` is cheaper than a missed commit.
- **Structure.** No new files.

## [21.162.0] - 2026-11-08

### fix: session end processes only what is new; skill paths that work in any project; an accurate commit reminder

- **Why.** 21.161.0 left four things open: the session-end hook could pass Claude Code's 1.5-second SessionEnd budget on a large transcript, two skills ran plugin scripts by a path that only exists inside the plugin's own repository, the commit reminder listed checks that had just passed, and fourteen follow-up fixes to the 21.160.0 skill rewrite had not been reviewed.
- **Session end follows the new part, not the whole transcript.** The interval save already refined only what a session wrote since its last save; that code is now one function (`updateSessionL1`) that SessionEnd uses too, instead of copying and re-refining the whole transcript. The session-intent check stops at the first execution request instead of parsing every line, and duplicate-L1 cleanup reads only first lines. Measured on a 64 MB transcript after an interval save: 1,277 ms → 169–341 ms. The raw transcript is copied only when `keepRaw` is set. Old-L1 pruning never deletes the ending session's own L1. When another process holds the memory index, the session's tail is still written to its L1.
- **Same L1 as before:** a new test shows that after an interval save and SessionEnd, the session's L1 equals a full refine of the transcript; the source-copying test that pinned the old full reprocess was replaced by it.
- **Skill paths:** lint runs `lint-obsidian.js` and `migrate-obsidian.js` from the plugin's scripts folder; status reads the version from the installed plugin, not the project; the Codex claude-to-agents skill runs a bundled script with `--project-dir`.
- **Commit reminder:** it now lists only checks that have not passed on the current files, using the runner's own rules — a `reuse:false`/`always` check that passed on these inputs and a check covered by a passing `coveredBy` check are no longer listed. `git commit` written inside a quoted string, a heredoc body or a comment no longer counts as a commit; a commit a shell runs (`bash -c "…"`, `powershell -Command "…"`, `cmd /c "…"`, also from a quoted shell path) still does.
- **Skill wording:** four spots from the review of the fourteen fixes — verifying's contract-change row applies Q2, regressing notifies as soon as the cap will be reached, discussing's Rule 4 lists what a Plan holds again, and planning/discussing point at the fields regressing Step 4a lists instead of "the same fields".
- **Structure.** New `codex-skills/claude-to-agents/scripts/claude-to-agents.js` (shim); `scripts/claude-to-agents.js` exports `main`.

## [21.161.0] - 2026-11-08

### fix: remove the dead session-end save path; one rule for when checks run

- **Why.** Two instructions contradicted others. The session-end message told the model to `printf` into `logbook.md`, which the memory skills forbid; and three texts disagreed on when the checks run in regressing (per ticket vs. per cycle).
- **The session-end save path could never run.** `[CRABSHELL_SAVE]` came only from `counter.js final`, the SessionEnd hook. Claude Code discards a SessionEnd hook's JSON output (`systemMessage` included; https://code.claude.com/docs/en/hooks.md), `systemMessage` never reaches the model anyway, and no model turn follows SessionEnd. The memory-autosave skill's only trigger was that token. It was left over from v13.5.0, which replaced the tool-count auto-save with delta updates.
- **Removed:** the SessionEnd message (both modes), the `quietStop` setting that chose between them, the memory-autosave skill, and its wiring check (V040). **Unchanged:** what SessionEnd saves (final L1, old-L1 pruning, delta extraction, session-state cleanup), the legacy counter reset without a session id (now covered by a test), and the `saveInterval` save, which is code.
- **When checks run:** the ticket template (after the discussion's last edit; the last ticket runs it) and the regressing cycle-verification reference (once per cycle) are the sources. The regressing skill now points to its reference, the Codex regressing and ticketing skills say the same thing, and "execution cycle" (one ticket) became "independent execution" so it no longer reads as a regressing cycle.
- **Doc fixes:** save-memory names memory-delta as the routine save; STRUCTURE skill counts (20 Claude, 13 Codex).
- **Structure.** Removed `skills/memory-autosave/`.

## [21.160.0] - 2026-11-08

### feat: plugin instructions shorter, same meaning

- **Why.** Asked whether the instructions Crabshell feeds the model are verbose, Claude answered yes: the CLAUDE.md rules block, a per-prompt block that restates it, and long skills. The model is the reader, so every extra word costs tokens on every request.
- **Same meaning, fewer words.** Repeats merged, history and reasons removed, every condition, number, command and exception kept. An independent reviewer compared old and new text for every file. The dropped qualifiers it found ("the user's", "explicit", "must", "as needed", "if there is one", one half of a pair) were restored.
- **Sizes (words, before → after):** per-prompt turn contract and Rules Quick-Check 576 → 526; CLAUDE.md rules block 1,788 → 1,733; skills 16,417 → 14,193; skill references 10,156 → 9,241; Codex skills 3,147 → 3,072; summarizer agents 401 → 324; changed hook notice and guard strings 820 → 762. Text that was already shortened once shrinks only a few percent when every condition stays.
- **Unchanged:** when anything is injected; the per-prompt block stays complete, because Codex sessions and Explore workers receive no CLAUDE.md rules; every heading, label and marker that hooks and checks read.
- **Fixed while rewriting:** ten skills told the model to find "Your ACTUAL project root is:", which no hook prints (now the `Project root:` line); memory-autosave described a banner and a folder layout the code does not produce; investigating paired reviewers with workers, against the risk-based review rule; the USER-MANUAL listed rule sections that no longer exist.
- **Budgets:** `_test-rule-wording.js` W6/W7 keep the rules block at most 10,600 and the checklist at most 2,700 characters.
- **Verifying skill (field report from a Godot project):** the `itemIdentity` example timeout was `30`, read as milliseconds; it is now `30000` with the unit stated. select-by-use ⑦: an identity `file` with a slash must be inside the project (an engine installed elsewhere goes through a wrapper), and an engine that parses its own flags needs `--` at the end of `args`. The "First" section: start with the kind of file that selects the most checks.
- **Structure.** No new files.

## [21.159.1] - 2026-11-08

### docs: the select-by-use method covers fields, copies, other runtimes, own selectors and measuring

- **Why.** Applying 21.159.0 in a real project showed five places the skill did not say what to do.
- **select-by-use.md:** report at the field accessor (one top-level field = one item), the general form of reporting where data is handed out and of scanning by kind; reporting lives on the record object, not the collection, so derived copies keep reporting; the itemIdentity command runs in the same runtime as the checks and calls the program's own fingerprint function; new ⑨ — a project selector inside one entry gives each child its own report file and keeps per-child records (prefer one selector); new ⑩ — measure one change from a clean baseline with --explain; a missing or broken report falls back to the check's declared inputs (⑧ and ⑨ now agree). No code change.

## [21.159.0] - 2026-11-07

### feat: checks rerun only when what they used changes — any language, any project

- **Why.** 21.158.0 said checking was sized to the change, but that was measured only in this repository. A check reran whenever a file it *read* changed. Programs that load all their data at start (games, card engines, config-heavy tools) therefore reran nearly every check for any one data edit: one content file reran 114 checks (~24 min) in one project, a one-line edit 52 checks (~12 min) in another, and two projects whose checks declared no inputs ran every check every time. Correction of the 21.158.0 claim: selection was by files read, not by what a change affects.
- **A check can report what it used.** The runner gives every check a report file through `CRABSHELL_USED_REPORT`; any program in any language (and its child processes) writes the files, folders or items it used, ending with a done marker. A passing run's report becomes the check's inputs inside its `reportScope` (default: its `inputs`); reads outside that scope stay inputs. No report, an empty one, one without the done marker, or a path that is not a project file means the check is chosen exactly as before.
- **Items inside one file.** For files holding many records or functions, the project's `itemIdentity` command prints each item's fingerprint and one for the rest of the file; a check that used one item reruns only when that item or the rest changes. Without the command the whole file counts. The runner parses no file format.
- **Gate check.** An entry marked `"gate": true` (for example the program's start-up validation of all data) runs first; checks narrowed by their reports are reused only while the gate passes on the current files, and become NOT_RUN when it fails.
- **Cases inside one entry.** A command with `{cases}` gets only the cases whose used inputs changed; each case keeps its own record.
- **Runner updates keep passes.** Only code that can change a result (`contract.js`, `execute.js`, the tracer source) voids recorded passes; changes to how inputs are recorded do not (the schema version is raised by hand when inputs widen). This release raises it once.
- **One record kind.** A traced check that starts a program the tracer cannot follow but declares `inputs` is recorded as declared (traced reads plus declared inputs); the "unknown inputs" notice, `--replay` and the copy detector read the same kind.
- **Skill and rule.** The verifying skill's new reference `select-by-use.md` tells Claude how to make a project's checks report what they use (report where data is handed out, scan through a kind index, put start-up validation in a gate, report only functions that ran, declare `inputs` only where nothing can report, split shared code). One rule line: a change that reruns checks it does not affect is a defect, fixed with that method, never with a time target or a count cap.
- **Structure.** New runner module `skills/verifying/scripts/runner/used-report.js` (the report format, reading a check's report, running the project's `itemIdentity` command, `{cases}` expansion); new reference `skills/verifying/references/select-by-use.md` (how to make a project's checks report what they use).
- **Fix: 30-day memory cleanup counted one day too many** after a daylight-saving change, in the evening hour: old session files and logs were pruned or archived a day early. Days are now counted midnight to midnight (`scripts/counter.js`, one function for both places).
- **Shorter communication rule.** The Simple Communication rule is shorter (956 → 788 characters) with every instruction kept.

## [21.158.0] - 2026-11-07

### feat: checks sized to the change — one run before the commit, side by side, fewer checks per edit, and tests that do not copy the code

- **Why.** A few changed lines still cost hours of checking: the release step threw every recorded pass away (`--no-reuse`) and reran everything, checks ran one at a time, a one-line change in `scripts/constants.js` or `scripts/utils.js` ran all 122 checks, and tests copied product wording, so rewording a rule meant hunting through tests. Small edits should not trigger multi-hour full check runs. Research applied, none redone: I086 (verifiers that need no edit per release), I095 (file-level selection; only structure lowers it), I096 (verification proportional to change risk).
- **One run, before the commit.** The release step is one `node .crabshell/verification/run-verify.js --changed --slow` after the release's last edit, version files included (passes on unchanged inputs kept; heavy checks whose inputs changed included); every check runs only when the user asks. The verifying skill, the ticket template and the regressing cycle reference say the same: while editing, run only the test being written, by name through the runner, so its pass is kept.
- **Nudges, never blocks.** A declared check run by hand gets one hint that its pass is not recorded and how to run it through the runner. A `git commit` with files changed since the checks last passed gets one reminder to run `--changed` (`scripts/core/commit-reminder.js`, both hosts' PreToolUse; it lists what `--changed` would run, the same routine choice). Every run says how many check runs there were since the last commit.
- **Fewer checks per edit.** `changed.global` no longer lists `scripts/constants.js` and `scripts/utils.js` (added in 21.126.0 when tracing was incomplete; the checks that read them are traced now). A folder a check only listed or probed counts by its names, not by every file in it: the tracer records copies and recursive listings separately, and a copied folder's files are listed in the record (records made before keep the old rule until their check runs again).
- **Runner.** Several check ids in one run (`run-verify.js <id> <id> …`). Side by side by default — half of what the machine can run in parallel (`jobs` overrides), started `startSpacingMs` apart (default 250) while `minFreeMemoryMB` is free (default 2048; `memoryShare` still applies when set); without a declared `jobs`, a check not traced as running on the runner's Node runs alone until it gets `"exclusive": false` or a `group`. `riskPaths`: a changed file under these paths brings the heavy checks whose inputs changed into a routine run. A check that failed and then passed on the same inputs is quarantined from routine runs and named until its test file changes; a check with a standing failure is never left out. A failure that is only a `forbiddenChanges` change runs once more, and passes (with a notice) when the second run writes none of those files. `--replay N` estimates from the records what routine runs would have cost on the last N commits, running nothing. The manifest's run settings moved to `runner/settings.js` (they decide no result, so adding one no longer reruns every check); new modules `routine.js`, `recheck.js`, `replay.js`, `test-hygiene.js`.
- **Copy detector.** A changed test that ran and holds quoted prose word for word from its own inputs (at least `copyLiteralMinChars` characters, default 40; commands, code and paths are spellings and are not counted) is named in the run's notices. Only changed tests are read.
- **Tests rewritten.** Tests that pinned rule and message wording now take the expected text from the source or check behavior across a boundary (every checklist line reaches the model on two turn kinds, every RULES line reaches CLAUDE.md, the worker contract reaches subagents); retired wording is one list per test. `_test-rule-wording.js` went from 38 wording checks to 5. Each rewrite was tried both ways: a reworded source line passes, a broken behavior fails. Seven tests no longer leave temporary folders behind after a pass.
- **Rules and templates.** The VERIFICATION block centers on one sentence (after the last edit, run once the checks that touch what changed and read their output; unchanged inputs are not run again), 1,499 → 1,331 characters, nothing dropped. A ticket's Verification Results record, per acceptance criterion, the command run or file read, its output line and pass/fail (the Prediction/Observation/Gap table and the Evidence Gate checklist are gone). Independent work runs in parallel again: the "Parallel Work Check" reminder (lost in 21.106.0, commit `420201b`, when fixed worker counts were retired) replaces "Delegation Check", the rules' Workflows line and a new per-prompt checklist line say parts that touch different files and need no result from each other run at the same time, and the regressing skill and ticket template follow.
- **Structure.** Shared modules that about 100 checks read are split by responsibility, so a check reads only the part it uses: 11 new modules in `scripts/core/` (`rules-text`, `doc-types`, `limits`, `memory-budgets`, `memory-index-file`, `file-lock`, `transcript`, `regressing-phase`, `regressing-reminder`, `doc-lookup`, `project-memory`); `load-memory.js` no longer loads the whole prompt hook for the CLAUDE.md sync, and `getPostCompactWarning` moved to `core/first-turn-context.js` (which ends a lazy require cycle). Code was moved, not changed. `_test-native-result-evidence.js` (four writers at once) runs alone as V061; M11 in `_test-multisession-memory.js` waits for both contenders instead of a fixed 600 ms.
- **V015** runs its hosts in a temporary folder, not in this repository.
- **Contract changes.** A declared check run by hand now gets one hint. Wording pins removed from `_test-rule-wording.js`, `_test-inject-rules.js`, `_test-shared-context.js`, `_test-subagent-context.js`, `_test-orchestration-defaults.js`, `_test-cross-runtime-manifest.js`, `_test-runner-reuse.js`, `_test-turn-state.js`, `_test-parallel-reminder.js`, `_test-cross-runtime-workflow-restart.js`, `_test-legacy-orchestration-retirement.js`. `_test-runner-policy.js` P4/P6/P9 follow the side-by-side default; P5 waits longer so a busy machine does not keep its checks apart.
- **Measured.** The release check (`--changed --slow`, run once) ran 104 of 122 checks side by side in 226 s, all passing (nearly everything reran once because the tracer changed). A one-line edit now selects (routine checks plus 3 heavy ones named): `scripts/constants.js` 122 → 101, `scripts/utils.js` 122 → 100, `scripts/shared-context.js` 81 → 68, `scripts/regressing-state.js` 75 → 72, `scripts/inject-rules.js` 63 → 60, `scripts/transcript-utils.js` 93 → 92; the parts every hook needs (storage names, project folder, JSON I/O) stay near 100. `--replay 25` over the last 25 release commits: 2–119 checks per commit (median 61), about 19 s median and 90 s at most side by side — each of those releases also changed the rule text that about 60 checks read through the hooks. In a project whose checks are all non-Node with declared inputs, the same rules apply; there, a file no check declares (a README) still reruns every declared check, the existing safety rule. Another process writing a guarded file every 3–10 s caused no false failure in 120 check runs (10 cleared by the re-check); writing every 0.5–2.5 s, faster than one check runs, still fails 23 of 120.

## [21.157.0] - 2026-11-07

### feat: before every answer — "Is this your best? Is it simple and clear?"

- **Why.** The per-prompt checklist asked "Is this your best?" only before handing over a result and never asked whether the answer was simple and clear; long status reports went out where one line would have done. Users requested a pre-answer self-check for quality and conciseness.
- **Change.** The Rules Quick-Check line (`scripts/shared-context.js` `COMPRESSED_CHECKLIST`, added to every turn's first prompt and to subagents) now reads: "Is this your best? Is it simple and clear — only what the reader needs, nothing they must ask back about? Ask both before every answer and before handing over any result (design, plan, code); if either is no, fix it before sending."
- **Contract change.** `_test-rule-wording.js` W35 checks the new wording (same place: after the common-sense line, before the coding line).
- **Repository.** The root CLAUDE.md project rules (a development file, not plugin context) drop an old line and add the release step that rebuilds `released-launchers.json`, the `/plugin` reload note and two hooks missing from the model-upgrade audit list.

## [21.156.0] - 2026-11-07

### fix: memory notices — once per turn, and a question gets its answer before the save

- **Why.** The pending-save notice told Claude to run the save "before other work, on every kind of turn (questions included)", so a plain question waited behind two or three tool calls; and while the summarizers ran, every message of the same turn (queued messages, task reports) carried the same notice again — one session's transcript held 237 notice lines for 22 saves (D149).
- **Once per turn.** The pending-save (`[CRABSHELL_DELTA]`), archive-summary (`[CRABSHELL_ROTATE]`) and Codex pending notices go on a host turn's first prompt only (`core/turn-state` `notePrompt` now returns `newTurn`); a new turn with the work still pending gets them again. Input without a turn number gets them on every prompt, as before.
- **Answer first.** The wording follows the latest text the user wrote this turn: an execution request saves before other work; any other turn answers first and invokes the skill in the same response. A notice given answer-first whose work shows no progress by the next turn (no prepared job, no finished save, the same pending archives) comes back before other work, so a save is at most one turn late; an unreadable record also falls back to before-other-work.
- **No silent drops.** The notices no longer sit behind `rulesInjectionFrequency` (a prompt that skips the fixed block still gets them), and the hook's error fallback sends them with the basic rules. `[rules injected]` is printed only when the fixed block was added.
- **Code.** New `scripts/core/memory-notice.js` (notice table, `checkDeltaPending`/`checkRotationPending` moved here, progress signature, per-session `memory-notice` record); `inject-rules.js` keeps `DELTA_INSTRUCTION`, `ROTATION_INSTRUCTION`, `checkDeltaPending` and `checkRotationPending` as exports. New tests `scripts/_test-memory-notice.js` and `scripts/_test-memory-notice-timing.js` (real captured Claude Code 2.1.319 payloads). They take the expected notice text from the notice module, not copied wording: rewording two notice phrases left all six notice-related test files passing with no test edited.
- **Setting.** `deltaMinBytes` in `.crabshell/memory/config.json` sets how much queued session input waits before the memory-save notice (default 20480 bytes; it was a fixed number).
- **Contract changes.** A queued prompt of the same turn no longer repeats the pending-save notice (21.154.0 kept it; `_test-turn-state.js` flipped). The notice no longer says "questions included"; the memory-delta and memory-rotate skills say when to run (a work request or a skipped save: first; otherwise after the answer, in the same response). The trigger tokens' producer moved from `inject-rules.js` to `core/memory-notice.js` (wiring contract updated). Not captured: whether a task report keeps its turn's `prompt_id`; if it does not, it counts as a new turn and gets the notice once more.

## [21.155.0] - 2026-11-07

### fix: CLAUDE.md follows the installed rules — at session start and on every request, not once per session

- **Why.** After `/plugin` updated the rules (21.153.0, 21.154.0), CLAUDE.md kept the old rules block: since 21.107.0 the block was rewritten only on the first execution prompt of a session, so a session that had already used it, a new session that only got questions, and every project in between stayed stale. The 21.153.0 commit itself shipped this repository's CLAUDE.md with the old block (D148).
- **When it updates.** The managed block (between `## CRITICAL RULES (Core Principles Alignment)` and `---Add your project-specific rules below this line---`) is compared with the installed rules at every Claude session start and on every execution prompt, and rewritten only when it differs. Claude Code reads CLAUDE.md before session-start hooks run (measured), so a session that rewrites it runs on the text it already read; the next session gets the new rules.
- **Contract change.** Session start may now write one thing: the managed block of an existing CLAUDE.md that has both markers. It never creates CLAUDE.md and never prepends to a file without markers (an execution prompt still does both). Question turns still write nothing to CLAUDE.md.
- **Behaviour changes.** A deleted CLAUDE.md or one without markers is recreated or gets the rules prepended on every execution prompt, not once per session; edits inside the managed block are reverted on the next session start or request. A failed rewrite prints `Claude rule synchronization failed: …` on stderr and no longer makes the whole per-session lifecycle (cleanup, pressure reset) run again on each request.
- **A plugin's own source checkout.** When the project declares the same plugin name in `.claude-plugin/plugin.json` as the running plugin and lives at another path, the installed copy does not rewrite its CLAUDE.md (during a release the checkout's rules are the newer ones). `scripts/_test-rules-and-injection.js` R10/R11 fail when this repository's CLAUDE.md block differs from the source RULES.
- **Code.** CLAUDE.md handling moved to `scripts/core/claude-md-rules.js` (`syncRulesToClaudeMd(projectDir, { rules, pluginRoot, updateOnly })` → `{ written, skipped, error }`, `isOwnSourceCheckout`); `inject-rules.js` keeps `syncRulesToClaudeMd(projectDir)` (boolean) and adds `syncClaudeMdRules`; `execution-lifecycle.js` no longer takes `syncRules`. New test `scripts/_test-claude-md-sync.js`.

## [21.154.0] - 2026-11-07

### fix: hooks know the turn — one rule block per turn, no "continue" on question turns, the right ticket reminder

- **Why.** In one session the per-turn rule block was added 2–24 times in a single turn (every queued or cross-session message re-ran UserPromptSubmit; 53 of 462 turns had more than one); the Stop hook demanded "continue" after the user asked a question or scolded; and the "Document update pending" reminder named a ticket nobody had started, compared no times and counted another session's edits (D147).
- **One block per turn.** `scripts/core/turn-id.js` reads the host's turn number (Claude `prompt_id`, Codex `turn_id`; a message arriving mid-turn keeps its turn's number — captured on Claude Code 2.1.319, `scripts/fixtures/hook-payloads/native/claude-UserPromptSubmit-*.json`). `scripts/core/turn-state.js` keeps a per-session turn record; `inject-rules.js` adds the fixed block once per turn, and later prompts of the turn get only the changing notices (memory save, archive summaries, workflow and ticket notices, relevant memory).
- **Text the user did not write issues no instructions.** `core/turn-intent.js` `userAuthoredText`: another session's message and task reports never count; pasted text counts only when it is all the user sent (paired by id). Another session's message can no longer authorize work.
- **Stop follows the latest user message.** After an execution request, a later question or reprimand from the user in the same turn ends the turn without "continue" (`completion-control` and `doc-watchdog`); the authorization stays for the next "continue".
- **Ticket reminder.** `doc-watchdog.js` keeps its edit record per session and reminds only in this session's execution turn, only about unfinished workflow tickets (status from the ticket INDEX) not updated after this session's last code edit, preferring tickets this session wrote; another session's workflow gives none. Message: "Document update pending: {IDs} was not updated after your code edit to {file} at {time}. Add a work log entry to it before ending the turn."
- **Contract changes.** Question-turn hooks write Crabshell's per-session turn record (`.crabshell/memory/session-state/`) and nothing else; the old shared `doc-watchdog.json` is no longer read. After a question or reprimand the session waits for the user's next request instead of being pushed on ("계속" resumes the authorized work). Per-session records key on the first 8 characters of the session id (as since v21.124.0), so two Codex sessions whose time-ordered ids share that prefix share the turn and doc-watchdog records; Claude ids are random.

## [21.153.0] - 2026-11-07

### feat: checks run only when what they read changed; hooks and runner share one view; plans carry a design check

- **Why.** In projects using Crabshell, one changed line led to hours of checking: the commit gate re-ran checks before every commit, writing a ticket's Final Verification re-ran them again, changed tests ran twice more against HEAD, and any file the runner could not place selected every check. D143 (check optimization) and D145 (design-first verification) replace those repeats.
- **No forced repeats.** The commit gate no longer blocks a commit; verify-guard is unwired (writing a Final Verification runs nothing); comparing a changed test with HEAD is opt-in (`--fail-before`).
- **The runner chooses by content.** A check runs again only when its fingerprint — its entry's run fields, its program, the runner's decision code, the platform and the content of its inputs — is not among the ones it passed with (`passHistory`). Inputs are traced (Node), declared (`inputs`), or unknown (the whole project, for that check only). A changed file no check reads or declares runs the declared-input checks once. Git is not needed. The runner is split into modules under `runner/` beside a small launcher.
- **Order, retries, parallel.** `--changed` runs the check that failed last time first, then new checks, then the quickest; it stops at a new failure (the rest run next time). A check that fails on inputs it passed with runs again up to `retries` (default 1) and is named `Flaky:`. `jobs`, `memoryShare`, `exclusive` and `group` run checks side by side within the machine's limits. `slow` checks (and any whose median pass time exceeds `slowAfterSeconds`, default 300) wait for `--slow`, a full run or the release.
- **Hooks know tools by shape.** Shell calls and file writes are recognized by their payload, whatever the tool is named (Claude and Codex). A command counts as a check only when the manifest declares it (`tools` or an entry); `wrappers` (e.g. `["rtk"]`) and environment-variable prefixes are understood. Running a declared check by hand on the files it last passed with is answered from its record; `CRABSHELL_RERUN=1` runs it anyway. After a hand run, one hint each when an entry needs `inputs`, `slow` or `outputs`; an undeclared command over `suggestAfterSeconds` (default 15) that runs twice on the same files gets one hint to declare it. `run-verify.js --explain` prints each check `--changed` would run with its first reason.
- **One view for hooks and runner.** Completion evidence uses the project's content identity as the runner sees it (one snapshot, one exclusion rule: Crabshell's storage outside the verification folder is not a project file; `exclude` and entry `outputs` are not inputs). Folders git ignores are not walked (the list is kept and refreshed only when a rule file changes or a new folder appears): a 20,000-file ignored folder cost each hook call a second, now under 2 ms.
- **Runner copies stay current.** Each session start copies changed runner modules into the project and replaces a launcher Crabshell released; a launcher the user edited is kept and named once.
- **Fail-open hooks.** Claude and Codex PreToolUse share one check runner (each check loads in its own try); without the runner's modules the path guard still decides, a blocking check without a judgment does not block, and evidence without a fingerprint is no evidence.
- **Design-first plans (D145).** A discussion's plan carries five design lines (Values, Structure, Start state, User burden, Design review) before its first ticket (docs-guard and the Codex ticket command); post-build verification is one check run after the last edit (B.9 merged into Step B; Skeptical calibration, a minimum of two Coherence methods, re-running decisive observations and sentence-count minimums removed).
- **Rules and checklist (D144, D146).** RULES are shorter (2,080 → 1,792 words, every instruction kept) and gain **Skills** (open and follow the skills that cover a task, again for each new deliverable) and **Code** (no hardcoding — no value, name, path or assumption fixed to the cases seen; a project-changeable parameter with a default is fine; split by responsibility; check the structure before a special case). The per-prompt checklist (518 → 444 words) carries a Skills line, "Is this your best? …" and a Code line (`_test-rule-wording.js` W35–W38).
- **After updating.** (1) Every non-slow check runs once on the first `--changed`: records from the older runner count as none, and the runner's decision-code identity is now computed without comment lines (later releases that only change comments in those modules rerun nothing). (2) A project whose only check was a package.json `test` script: move it into the manifest's `tools` (the verifying skill does this); Crabshell no longer reads package.json. (3) A check with unknown inputs no longer reruns when a file git ignores changes; declare such files in `inputs`. (4) Not yet confirmed: a real Codex `apply_patch` hook payload (recognition is tested on synthetic shapes).
- **This repository.** V005, V012, V015 and the new V060 (this repository's real-record selection check) are `slow`. Release checklist step (5d) runs every check once with `--no-reuse`; `scripts/build-released-launchers.js` rebuilds `skills/verifying/scripts/released-launchers.json` at release.

## [21.152.0] - 2026-11-03

### feat: rule for a memory budget before code runs

- **Why.** In another project a decoding function written for CPU was moved onto a GPU whose memory is system memory. It fed the model a new input width every step, and the caching allocator reserved 63 GB for 2.2 GB of live tensors until the system ran short and the run was stopped; the fixes after it were a cap and a stress test, not a design. The user: "메모리 좀 최적화 하면서 코딩하면 안됨?", and asked that it hold in every project. No plugin rule covered memory in code; the user's own memory rule covered running tests and processes only. The user approved the line as worded.
- **Memory** (RULES WORKING RULES, after Temporary files): "anything you write or run has a memory budget before it runs — compute the peak from the largest input it will get (batch × length × bytes, weights, optimizer and cache state) and keep allocations inside it: no structure that grows with step or iteration count, one buffer reused instead of a new allocation per step, and a hard cap when the hardware is shared or GPU memory is system memory. Before moving a function to another device or a larger input, read how it allocates. Long runs log their peak and stop themselves above the budget. When memory runs out, read the kernel log and the process list before naming a cause."
- **Not in the per-prompt checklist** (the subagent context limit, as in v21.147.0 and v21.151.0). `_test-rule-wording.js` W34 checks the line word for word and its position.

## [21.151.0] - 2026-11-02

### feat: rules for rows and columns, and asking to commit

- **Why.** The user: "글을 쓰든 칸을 만들든 뭘하든 오와 열을 맞추라고" — rows and columns were left unaligned in text, tables and screens, checked by the settings or by eye; the only alignment rules were in a game-screen skill and project notes. And: "커밋을 요청을 하라고" — the host's "commit only when the user asks" left finished, verified work uncommitted with nothing said. The user approved both lines as worded.
- **Rows and columns** (RULES WORKING RULES, after the no-whole-file-rewrite line): "anything a person sees — text, tables, lists, code blocks, screens, images — keeps rows and columns: items of one kind share the same start edge, width, height and spacing. Check it on the rendered result by measuring (pixel edges; display columns, one Korean character = two), not by the settings or by eye. Fix it with fixed widths or one shared grid, never by deleting content."
- **Commits** (RULES ADDITIONAL RULES, right after the git rule): "when finished, verified changes are still uncommitted, ask the user to commit them and say in one line what the commit would contain; never leave them uncommitted without saying so."
- **Not in the per-prompt checklist** (the subagent context limit, as in v21.147.0). `_test-rule-wording.js` W32 and W33 check both lines word for word and their position.

## [21.150.0] - 2026-11-02

### fix: fail-before marks survive runs that do not compare; V013 split into per-test output checks

- **Why.** The two items left after v21.149.0. A failed HEAD comparison (a changed test that also passes on the old code) marked the check, but an explicit-id run or the Final Verification guard's `--no-fail-before` run cleared the mark when the check itself passed, without comparing again. And V013 reran the 11 cross-runtime tests as one bundle to check named lines in their output, so changing one of them ran all 11.
- **Runner** (`run-verify.js`, both copies): failure marks record their kind (`lastFailedKind`: `check` or `fail-before`); a `fail-before` mark is cleared only by a `--changed` run with fail-before on, when the comparison passes or the check is no longer compared (a hand-picked `--files` list is not taken as proof of that). New assertion `stdoutMatches` (`pattern`, optional `flags`); new discovery field `fileAssertions` adds assertions to one discovered file; an unknown file or an invalid pattern is a manifest error.
- **Manifest:** V013 removed; V059 carries the 21 named-output checks on the 10 cross-runtime tests that print them; V059's `coveredBy` keeps only the Claude install test (V015). `scripts/verify-cross-runtime.js` stays for manual runs and reads its list from the manifest.

## [21.149.0] - 2026-11-02

### fix: failed checks run again; failing runs keep the passing records; estimates count HEAD comparisons

- **Why.** Three gaps left from D137. A `--changed` run's estimate left out the HEAD comparison runs of changed tests (236 s estimated, 366.5 s real). A timed-out check stored its timeout as its duration, so later estimates stayed inflated and the Final Verification guard kept skipping. When any check failed, the runner kept none of the new dependency records — and nothing made the next `--changed` run a failed check again, so a check that failed without any change to what it reads could drop out of the next run.
- **Runner** (`run-verify.js`, both copies): the dry run adds each changed test's HEAD comparison runs (twice its recorded duration, once for a test new to HEAD; exempt tests add nothing) and prints `failBeforeTargets`. A timed-out result keeps the previous `lastDurationMs`. A failing run still writes the fresh records of the checks that passed; a failed check keeps its old dependency record, loses its pass key and gets `lastFailedAt`, and `--changed` selects it ("failed in the last run") until it passes. A full run with failures still records `manifestHash`. A failed check's files and test are left out of the "load map is older than" comparison, so a new check committed while still failing does not turn the next `--changed` into a full run.
- **Measured.** The release gate run took 501.6 s against a dry-run estimate of 495.4 s (the v21.147.0 estimate was 36% short).
- **Tests:** `_test-runner-reuse.js` (estimate, timeout, failing-run records, re-selection, full-run manifest hash); `_test-changed-runner.js` R22/R34 now check the new failing-run records, R45 starts from a re-synced map, R46 covers a new check committed while failing.

## [21.148.0] - 2026-11-02

### fix: the Final Verification guard skips a check run it cannot finish; subagents get the whole checklist

- **Why.** `verify-guard.js` runs the changed-file check (60 s limit) when a ticket's Final Verification is written. With an uncommitted runner or manifest change that selection is every check (about 6 minutes): the guard waited the full minute, was killed, allowed the write anyway, and on Windows could leave test processes running. Separately, the subagent context was cut at 6,000 characters; an active regressing task scope pushed it past that and cut off the end of the checklist (6,412 characters measured in D135).
- **Guard:** before running, it asks the runner for the same `--changed --no-fail-before` selection as a dry run; when `estimatedSeconds` is over 40 s it allows the write without running and tells the model that no check ran there and that the commit gate's `--changed` run is the verification to cite. With no estimate (older runner copies, a failed dry run) it runs as before.
- **Subagent context:** cap 9,500 characters, below the host's 10,000-character limit for hook context.
- **Tests:** `_test-verify-guard.js` (an over-budget selection is not run), `_test-subagent-context.js` (a long regressing scope keeps the checklist's last line). The three native install tests (`_test-codex-native-install.js`, `_test-claude-native-install.js`, `_test-codex-windows-hook-command.js`) retry removing their temp folder: a Codex child process still holding it (EBUSY) failed V015 twice while this release was checked.

## [21.147.0] - 2026-11-02

### feat: fewer repeated checks — keep the person's results, select changed manifest entries, skip duplicate runs; rule: waiting is not work

- **Why.** Checking v21.146.0 found three wastes: the guard's internal check run overwrote `last-run.json` with `[]`, so the file a rule tells agents to read held the wrong run; a manifest change made `--changed` run all 98 checks (390 s); V013 re-ran 11 tests that V059 already runs one by one, and V015 re-runs the tests of V005 and `_test-claude-native-install.js`. Another session relayed a second defect: an agent posted status-only check-ins for an hour while delegated work ran.
- **Runner** (`run-verify.js`, both copies): runs with `CRABSHELL_VERIFY_JSON=1` or `--no-fail-before` (the guard's calls) and runs with nothing selected no longer write `last-run.json` or print a `Full results:` line. A changed manifest is compared entry by entry with the entries the load map was written under (`entryHash` per record, `manifestHash` for the other top-level fields): changed or new entries and the checks that read the manifest are selected; removed entries need nothing; a top-level change (except `created`/`updated`) or a map without these hashes keeps the full fallback. Comparing with the load map, not HEAD, also catches entry changes that arrived by pull or a commit made without a check run. New entry field `coveredBy` (a check id; a file→id map on discovery entries): when the covering check is selected, it runs first, and its PASS skips the covered check, reported as `covered by <id>`; if it fails or times out, the covered check runs itself. A covered entry may not have its own assertions, and its forbidden changes must be a subset of the covering entry's; a check with no record yet, explicit ids, `--no-reuse` and changed tests compared on HEAD are never covered, and `reuse: false`/`always` entries are covered only by a covering run made in the same run, not a reused pass. `--dry-run` adds `wouldCover`.
- **Manifest:** V005 and V059's `_test-claude-native-install.js` are `coveredBy` V015, and V059's 11 cross-runtime tests are `coveredBy` V013 (V013 also checks named observations in each test's output, which V059 does not, so it stays); V015 and V013 now forbid changes to `.crabshell/memory/logbook.md`, as V059 does for those tests.
- **Rules** (`inject-rules.js`): "Waiting is not work" — while delegated work or a long check runs, do the steps of the already confirmed plan or ticket that do not need its result, but run no check on files still being written; a status-only reply only when no such step exists, naming what was checked; supervision prompts carry the same instruction. A repeated correction reopens the earlier fix (git log -S, or the memory logbook) and fixes the type, not one instance.
- **Tests:** `_test-runner-reuse.js` (45 new cases; they fail on the v21.146.0 runner), `_test-verify-guard.js` (guard runs leave no results file), `_test-changed-runner.js` (R28/R32 accept the new manifest reason), `_test-rule-wording.js` W30–W31 (W24 no longer pins the end of the defect-type line).

## [21.146.0] - 2026-11-02

### feat: less checking waste — reuse unchanged passes, short output, small-change path

- **Why.** A one-sentence rule change took two process documents (190 lines) and four 65-check runs; two runs repeated an unchanged check set because the 92 KB output was cut short. The user: "한줄 고치는데 총검사 이지랄", "디스커션 리그레싱 해서 둘다 해". Research: I095.
- **Runner** (`run-verify.js`, both copies): a check whose key (manifest entry, runner hash, Node version, test file and recorded files' content, recorded folders' name lists) matches its last pass is reported PASS with `reused: true` and not run; failures and timeouts are never reused, and neither are a fallback full run (unknown dependencies), a check named explicitly, an `always` entry, a check with no recorded files, or a pass older than 7 days; the key is taken right before the check runs and stored only if its inputs did not change while it ran; `"reuse": false` on an entry or `"reuseExclude"` on a discovery entry, and `--no-reuse`, turn it off. Default output is a verdict line, failed checks, the `Verification Results` line and `Full results: <path>`; the full JSON goes to `last-run.json` and to stdout only with `--json` or `CRABSHELL_VERIFY_JSON=1` (`verify-guard.js` sets it; an older guard calling with `--no-fail-before` still gets the JSON). `last-run.json` is written through a temporary file, and its path is printed only when the write succeeded. Manual checks are counted as waiting for a person, not as run. Results carry `durationMs`; `--dry-run` adds `reasons` and `estimatedSeconds`.
- **Manifest:** V005, V012, V013, V015 never reused (installed CLIs, live sessions, machine-dependent runs); V059 excludes `scripts/_test-claude-native-install.js` and `scripts/_test-codex-windows-hook-command.js`.
- **Rules** (`inject-rules.js`, `shared-context.js`): a small change — a few lines in one or two files with no hook, guard or gate behavior, including the code they run — skips the discussion and ticket and runs the changed-file check once; check once after the last edit of a batch and do not re-run a check that passed on unchanged inputs.
- **Limit.** Reuse trusts the load map: reads by programs the tracer cannot see are covered only by the never-reuse list.
- **Tests:** `_test-runner-reuse.js` (new), `_test-changed-runner.js`, `_test-verification-runner.js`, `_test-verify-guard.js`, `_test-rule-wording.js` W26–W29.

## [21.145.0] - 2026-11-01

### feat: look for counter-evidence before answering

- **Why.** The user asked whether the five skills in Jakeschincariol/claude-illegal-codes were worth using. None was worth installing; the one idea the rules lacked came from `/crash-out`: search for evidence that would disprove a claim, not only evidence that confirms it. The user: "그 한줄 정돔나 규칙에 넣든가".
- **Rules** (`inject-rules.js`): Anti-Deception adds "For each claim the answer depends on, look for the evidence that would prove it wrong before the answer goes out, not only the evidence that fits it." The per-prompt checklist is unchanged.
- **Limit.** Whether answers change has not been measured; it shows only in later sessions.
- **Tests:** `_test-rule-wording.js` W25.

## [21.144.0] - 2026-11-01

### feat: anything a person will see or read starts from what that person is trying to do

- **Why.** The user kept correcting the same thing across screens and writing: the structure followed how the work was built, not how a person understands it, and corrections stopped at the spot pointed at. Written rules had not stopped it (I093), so this connects to the document gates.
- **New skill** `structuring` (Claude and Codex): the person's tasks, what belongs under what, what stays, reading order, their words, the lists to show before building, who checked it, and how a correction spreads.
- **Plan** (`discussing`, `regressing`, `scripts/core/plan-entry.js`, `docs-guard.js`, `codex-docs.js` with `--reader`): a new discussion ticket needs a filled `**Reader Structure:**` line, or `none: <reason>`. A Plan revision log entry counts.
- **Ticket** (`ticket-template.md`, `log-guard.js`, `codex-docs.js`): new `## Reader Check` records who tried the result and how a correction spread. Its placeholder blocks `verified`. Older tickets without it pass.
- **Rules** (`inject-rules.js`, `shared-context.js`): a correction is a defect type to find everywhere; an untried result is reported as "own checks passed, not tried by a person".
- **Limit.** The gates see only that a field is filled in. Nothing judges whether a person will understand the result. The effect on repeated corrections has not been measured.
- **Tests:** `_test-plan-first-guards.js` R1–R11, `_test-plan-first-docs.js` PF1, `_test-rule-wording.js` W24.

## [21.143.0] - 2026-10-22

### feat: a new, renamed or deleted test no longer makes `--changed` run everything

- **Why.** After v21.142.0 the user asked about the remaining item "새 테스트 파일도 전체로 안 넘어가게 고쳐", then said "응 고쳐 계획 보여줘" and "알아서 하시오". One empty new test file made `--changed` run all 98 checks ("load map has no record").
- **New check** (`planChanged`): a check with no record yet — a new, renamed or pulled test file — is selected and runs by itself; its test file is left out of the stale-map comparison, since it runs anyway. Anything that reads the new file records it, so the changed-file rule still selects that check. A passing run records it (v21.142.0), and after that it is selected like any other test. The reason shows `N new check(s)`.
- **Deleted test** (`planChanged`): a changed path that is gone from disk and was a test file in the map leaves nothing to run, so it no longer counts as "not in the load map". A deleted source file still selects the tests that read it, or runs everything when nothing read it.
- **Tests:** `_test-changed-runner.js` R46–R51.

## [21.142.0] - 2026-10-22

### feat: a changed test must fail on HEAD; `--changed` stays narrow

- **Why.** After I092 (does a check measure the right thing), the user asked what is worth applying, added "다시말하지만 나는 뭐 전체검사를 단어 하나 고쳤다고 하고싶지는 않음 / 검증 검사도 좀 효율적으로 잘 하고싶음", and said "둘 다 진행해" to two items: a programmatic fail-before check, and two `--changed` holes that ran all 97 checks.
- **Nothing changed** (`planChanged`): `--changed` runs only the checks that always run instead of every check. An edit git cannot see to the manifest, the runner or a test still runs everything through the stale-map rule.
- **Map refresh** (`main`): a passing `--changed` run traces the checks it runs and replaces their records in `test-map.json` with fresh times and content hashes, so the commit after a `--changed`-only run no longer makes the next `--changed` run everything (the open item of D130_T001). A failing run leaves the map as it was. A new file inside a folder that a check which did not run lists stays unrecorded (a `--files` list can leave it out).
- **Fail-before** (`failBeforeChecks`): in a `--changed` run, a changed test that passes and reads a changed file that is not a test also runs on HEAD, written into a temporary folder through a temporary git index (git-ignored files the test reads are copied in; the repository is not touched). The HEAD version of the test must pass there and the changed test must fail there. Result `FAIL_BEFORE:<id>`: PASS (it catches the change), FAIL (it passes on HEAD too; the run exits 1), manual (the HEAD version already fails there, or a new test cannot run there). Cost: two runs per such test, one for a new test file.
- **Exemptions:** `.crabshell/verification/fail-before-exempt.json`, `{ "<test file>": { "sha256": "…", "reason": "…" } }`, valid only for the content it hashes; the FAIL message prints the line. `--no-fail-before` skips the comparison; verify-guard passes it (its hook has a 60-second limit), and it does not unlock the commit gate, which accepts only the declared command.
- **Tests:** `_test-changed-runner.js` R20 (now: nothing changed runs only the always-run checks), R32–R34, R45 (map), R35–R44 (fail-before).

## [21.141.0] - 2026-10-21

### feat: Depth and outside-judge rules

- **Why.** The user asked what in felixrieseberg.com "How to be more ambitious: A tutorial for humans with models" belongs in the plugin's rules, saw two lines taken from its Depth section, and said "진행". The article: "models often switch vocabulary without actually switching methods"; "Do *not* ask the model to judge itself … insist on outside validation".
- **Depth** (RULES PRINCIPLES, right after Take Pride): "when a task calls for expertise, use the methods and tools a top practitioner would use, starting from the rawest material available; changing vocabulary is not changing method." It changes the method, not the scope: Scope Preservation still bounds what is delivered, and Human Oversight still asks before external installs.
- **Outside judge** (RULES VERIFICATION, after the first sentence): "Your own reading of your work is not verification; the evidence is a tool result or a check outside your judgment." A file opened with a tool is a tool result, so static inspection still counts.
- **Not taken:** Altitude (conflicts with Scope Preservation), Range (a technique for the user), "keep going" ("Never recommend giving up" already says it). Not in the per-prompt checklist.
- **Tests:** `_test-rule-wording.js` W22 (Depth word for word, right after Take Pride), W23 (the sentence right after the match-the-method sentence).

## [21.140.0] - 2026-10-20

### fix: a background check no longer blocks the commit gate

- **Why.** In v21.139.0's release a `run-verify.js --changed` run started in the background left a pending record; Claude sends no hook event when a background task ends, and `check-history.js` `currentCheck` returns nothing while any record is pending, so a later passing foreground run never unlocked the commit. The user: "고쳐".
- **Background launch** (`command-observation.js` sets `background` for a Claude `backgroundTaskId` or `run_in_background`): `recordCheck` drops its pending record and never counts it.
- **Superseded runs:** a newer conclusive result drops older pending runs of the same check (their results would be rejected as superseded anyway); other checks' pending runs stay.
- **Gate:** the block reason and a record notice say to run the check in the foreground.
- **Tests:** `_test-session-isolation.js` S7 (reason), S7b, S7c.

## [21.139.0] - 2026-10-20

### feat: verification checks the diff only

- **Why.** The user: "왜 그 TEST를 FULL로 하는지 잘 모르겠네 DIFF test 하라고 하지 않았나", then "이 플러그인에서 지시를 그렇게 해줘야한다", and "기본적인 업데이트는 변경된 것만 검사 돌리고 유저가 요청할때만 전체 검사를 하고 아니면 전체검사가 정말 필요하다 할때는 유저에게 물어봐라". The last releases ran all 97 checks; nothing in the plugin said otherwise, and several places pointed at the full run.
- **Rules** (RULES VERIFICATION and the per-prompt checklist): routine updates run only the checks the changed files touch (`run-verify.js --changed`); the full suite only when the user asks; a full run Claude thinks is needed — including a changed-file selector that would fall back to every check — is asked about first.
- **Commit gate:** a manifest with its runner now also counts `run-verify.js --changed` as a required check, even without `tools.changed`; the block reason names the changed-file check first and says the full check is for when the user asks.
- **verify-guard** runs the runner with `--changed`, and reads the results array only (a `--changed` summary line may contain `]`).
- **Verifying skill:** `--changed` is the default; "Run the full set before a release." is gone; `changed.global` should list only files every check depends on.
- **This repo's manifest:** `.claude-plugin/*.json` and `.codex-plugin/*.json` left `changed.global`; a version bump now adds only the version check (V009) instead of running all 97.
- **Tests:** `_test-rule-wording.js` W20–W21; `_test-gate-loosening.js` F3 (now `--changed` is required too), H4–H5.

## [21.138.0] - 2026-10-08

### feat: a Take Pride rule

- **Why.** The user asked for a rule to work at a quality one is proud of — "결과물에 자부심이 있을 퀄리티로 작업을 하라고" — and chose the rule-clause wording of the two shown.
- **Take Pride** (RULES PRINCIPLES, right after Common Sense): "do every piece of work at a quality you would be proud to put your name on. Before handing it over, ask: would I be proud of this? If not, it is not finished — improve it first." Common Sense asks whether anything would look weird; Take Pride asks whether the work is good.
- **Not in the per-prompt checklist:** the user asked for a rule clause only.
- **Tests:** `_test-rule-wording.js` W19 (the clause word for word, right after Common Sense).

## [21.137.0] - 2026-09-30

### feat: temporary files are deleted once the test is done

- **Why.** The user: "임시작업으로 tmp 같은걸 만들어서 테스트라든가 뭔가를 하고 나면 테스트가 끝나거나 하면 좀 임시 파일들은 안전하게 지우라고 지침 좀 넣어라". No rule said to clean up; the only deletion rule said to confirm before deleting any file.
- **Temporary files rule** (RULES WORKING RULES): a file or folder created only for a test or a one-off step — directly or through a script Claude runs — is deleted once that step is finished, before the work is handed over, without asking. Files the user asked for or will need are not temporary. Safely: note each path when it is created; delete only those paths, by exact path, never by wildcard; delete a folder recursively only if Claude created it; anything that existed before, or that Claude is not sure it made, stays and is reported to the user.
- **No contradiction.** Human Oversight ("Before deleting a file … confirm") and the per-prompt checklist ("deleting files … need explicit user approval first") now exempt Claude's own temporary files; otherwise the same turn would say "delete" and "ask first".
- **Tests:** `_test-rule-wording.js` W18 (the rule's phrases and both exemptions). W13 ran the prompt hook in an `os.tmpdir()` folder and never removed it (11 `rule-wording-hook-*` folders had piled up); it now removes that folder in `finally`. The 11 old folders were left in place and reported, as the rule says.

## [21.136.0] - 2026-09-28

### feat: a Common Sense rule; verification asks it; a shorter communication rule

- **Why.** The user: "논리적으로 생각하라는거랑 make sense 하게 작업하라는거랑 다르냐? 왜 매번 뭐 작업을 하면 상식적으로 이해가 안되는 작업을 자꾸함?" Every step followed a rule and the result still looked weird to the person using it. Be Logical checks that each step follows from evidence (and says "not plausibility"); no rule checked the whole result. The user's test: "내가 사람이라고 가정하고 이걸 사용하거나 읽어보는 사람인데 - 이게 이상한가?"
- **Common Sense principle** (RULES PRINCIPLES, after Be Logical): picture the user as the person who will use or read the result and ask whether anything would look weird to them — about the work before doing it and about the actual result, opened and looked at whole, before handing it over. A weird result is fixed first and not explained away; following a rule never excuses it. The rule separates itself from the plausibility Be Logical forbids (guessing causes). It carries no examples and no "purpose" test — the user rejected both while it was drafted.
- **Verification asks it.** The VERIFICATION paragraph and the per-prompt Verification line: every verification also asks whether the actual result would look weird to the user; if so, it fails even when every check passes (the user: "검증할때 항상 상식을 물어야할듯").
- **Per-prompt line.** The quick-check adds "Common sense: …", as D123 did for the plan-first rule, because CLAUDE.md alone did not get it followed.
- **Shorter Simple Communication.** The user found it too long; it went from 1,567 to 1,128 characters. Every rule is kept (all wording pinned by the tests stays); removed were the joining phrases, rationale and the "so did it happen or not?" test sentence.
- **Tests:** `_test-rule-wording.js` W14 (Common Sense after Be Logical, its phrases, no "purpose"), W15 (per-prompt line), W16 (verification sentence in both places), W17 (Simple Communication at most 1,200 characters), W13 now also requires the new line in the prompt hook output.

## [21.135.0] - 2026-09-25

### feat: the discussion carries the plan; tickets carry its specifics; results are compared with the discussion; a looser commit gate

- **Why.** The user asked for "디스커션(플랜) -티켓" (the discussion carries the plan). v21.130.0 (`99473cd`) dropped the plan document but gave the discussion no place for it; the rules ("one-pass work → a discussion with one ticket (record after doing)"), the regressing description ("do the work directly and record it with hotfix") and the hotfix description ("Record directly-performed one-pass work"), all from v21.112.0 (`f931284`), told Claude to build first and record later, and nothing in the per-prompt rules mentioned the document skills. After building, nothing compared the result with the discussion. The commit gate counted a check only when typed exactly as declared, so `rtk npm test`, `cd app && npm test` or `npm test > out.txt` never unlocked it.
- **Plan in the discussion.** The discussing template has a `## Plan`: **Approach**, **Changes (file → what)**, **Order**, **Rejected alternatives**, **Risks**, **Analysis**, **Intent Check**, **User confirmation**. It may be revised until the first ticket exists; later changes are `Plan revision` log entries. Regressing cycle plans (`Cycle {n} plan` log entries) use the same fields. Creating a discussion ends by asking for the Plan and the user's confirmation before tickets.
- **Tickets carry the specifics.** The ticket template has `## Implementation Details` (this ticket's part of the plan: file → function/section → what changes) and a `## Intent Fidelity` result section: one row per Intent Anchor item and Plan decision — result, deviation (none/partial/departed), evidence, reason or user approval. A departure without the user's approval keeps the ticket from verified.
- **Blocked in code.** The docs guard blocks a new `D###_T###` ticket whose discussion has no plan (a filled `## Plan`, or a `Plan` / `Plan revision` / `Cycle N plan` log entry) or whose Implementation Details is empty or TBD — also with the ticketing skill active (`scripts/core/plan-entry.js`). The Codex document tool refuses the same (`--how` fills a discussion's Plan, `--details` is required for a discussion ticket) and writes both new sections. The log guard blocks `verified` while Intent Fidelity still holds its placeholder; `done` and older tickets without the section are unaffected.
- **Results against the discussion.** Regressing cycle verification (`references/cycle-verification.md`) compares each result with D's Intent Anchor and the cycle plan, not only the ticket's own checks, and carries every partial or departed row into the next cycle and the Final Report; Step 4d's quality check requires them. The verifying skill's run mode maps results onto the discussion's IA items and names items with no evidence.
- **Plan first, in the rules.** The RULES Workflows line says work that changes files starts in a discussion whose Plan the user confirms, tickets carry its specifics, and the result is compared with the discussion; the per-prompt checklist names the discussing and ticketing skills. The planning, hotfix and regressing skills (both hosts) and `/crabshell:hotfix`'s description say the same.
- **Commit gate.** A declared check also counts with one `cd <dir> &&` before it (the folder must be where the check is declared), output redirection after it (`> file`, `>> file`, `2>&1`, `&> file`), or the `rtk` wrapper; package.json `test` also counts as `pnpm test`, `pnpm run test`, `yarn test`, `yarn run test` and `bun run test` (`bun test` runs Bun's own test runner, not the script); a manifest with its runner has `node .crabshell/verification/run-verify.js` as its full check even without `tools` (`--changed` does not count as the full check). Pipes, `;` and `||` are still not accepted — the exit status would come from another command — and the block reason now names the accepted commands and forms.
- **Tests:** `_test-plan-first-docs.js`, `_test-plan-first-guards.js`, `_test-gate-loosening.js`; `_test-rule-wording.js` W11–W13; `_test-d-parent-tickets.js` C1 and `_test-codex-docs.js` updated for the plan requirement (contract change).

## [21.134.0] - 2026-09-24

### feat: git is the record of changes (rule)

- **Why.** Asked why the memory auto-save had stopped, Claude gave a cause from a nearby CHANGELOG entry (an April experiment that failed on subscription accounts) instead of the commit that actually changed the notice (v21.123.0, `cae7ea4`). The user asked for a rule.
- **Rule (RULES → CLAUDE.md, ADDITIONAL RULES).** If git is not installed or the project is not a git repository, set it up — install git or run `git init` — after confirming with the user. See what changed with `git status` and `git diff`. Before saying what changed, when, or why — including why something changed or disappeared — check the git history first: find the commit that changed that text (`git log -S`, `git log -p`, `git blame`) and cite it. Files git does not track (ignored or outside the repository) get a single `.bak` right before modifying (the old "Non-git files" clause).
- **Tests:** `_test-rule-wording.js` W10.

## [21.133.0] - 2026-09-24

### fix: memory saves are mandatory again

- **Why.** v21.123.0 rewrote the pending-memory notice from `Invoke Skill tool NOW: skill="memory-delta"` to "use it when compatible with the current task", and the archive notice from a blocking step to an option. The aim was only to make the notice and the skill describe one procedure, but the save became optional: during long work Claude skipped it, and `logbook.md` got no entry from 2026-09-24 01:06 to 18:06 (local) while 740KB of input queued. Before v21.123.0 the logbook got 4–5 entries on each working day.
- **Notices.** `[CRABSHELL_DELTA]` now says to invoke `memory-delta` now, before other work, on every kind of turn including questions; installing Crabshell is the authorization for the save and its summarizer agents; a job whose summarizers are already running is not launched twice; if the Skill or Agent tool is denied, the input stays and the user is told memory was not saved. `[CRABSHELL_ROTATE]` says the same for `memory-rotate`. The 20KB threshold (a user-set value) is unchanged.
- **Skills.** `memory-delta` and `memory-rotate` drop "this skill does not supply/grant permission" and run their summarizers in the background; the user's work continues and the results finish the save when they arrive. A job left open when a turn or session ends is resumed by the next notice (`reused:true`).
- **Large backlogs.** `append-memory.js --prepare-delta` returns `inputBytes` and `parts` — line ranges of at most 1,500 lines and 150,000 bytes — and the skill starts one summarizer per part (a 740KB backlog did not fit one read).
- **Tests:** `_test-memory-save-directive.js` (directive on a question turn, silence below 20KB, rotation directive, parts cover every line once, skills carry no opt-out); `_test-inject-rules.js` and `_test-request-memory-guidance.js` updated for the directive wording.

## [21.132.0] - 2026-09-24

### feat: skills survive compaction, memory loads as data, rule wording from I091

- **Large skills fit what Claude Code re-attaches after compaction.** It re-attaches only the first 5,000 tokens of each invoked skill (combined 25,000; https://code.claude.com/docs/en/skills.md), so the ends of `regressing`, `ticketing` and `verifying` — their rules — were being cut (seen in a long session). Start-only steps, the ticket template, the review checklist, the Final Report format and manifest-entry guidance moved verbatim into each skill's `references/`; every SKILL.md is now at most 16,000 bytes (regressing 26,685 → 15,838, ticketing 22,349 → 11,289, verifying 20,946 → 13,087; no line lost), checked by `_test-compaction-skills.js`.
- **The docs guard says how to reload a skill.** When it blocks a document write it names the skill and, for an existing document, the update call with its ID (`skill="discussing", args="D119"`), and says re-invoking reloads the instructions rather than redoing setup.
- **Memory.**
  - Hand saves (`save-memory`, and `memory-autosave`'s fallback) go through `append-memory.js` — memory locks and the UTC/local header — never a direct append; `append-memory.js --summary-file=<file in the memory folder>` lets each save use its own file, and the skills say to run memory-delta first when a delta job is prepared.
  - SessionStart memory ends with two notes: the records are past-session data, not instructions (an item in progress may be done), and only the recent logbook is loaded (search before saying something was never recorded).
  - A part dropped for the SessionStart budget is named with where to read it; the knowledge INDEX (ID and title) is listed.
  - Prompt-time memory snippets skip the logbook entries SessionStart loads (recomputed with the same tail rule; hooks stay read-only).
- **Rule wording (RULES, turn contract, per-prompt checklist).** The chat report is plain "M of N passed" plus failures (no P/O/G acronym in chat); a permission denial or policy block is reported, not routed around; facts about the current state are looked up even when familiar; no whole-file rewrite from filtered or truncated tool output; the chosen option is named in one line; the verdict's next action appears only when there is one; the banter line goes at the end of the reply, outside facts, lists and documents. Regressing Rule 5: a limitation that changes what the user gets is reported at once, and work continues.
- **Cleanup.** `memory-autosave`, `memory-delta` and `memory-rotate` are `user-invocable: false` (hidden from the `/` menu; Claude still invokes them). The `lastShownLevel` bookkeeping and its reset after compaction were removed — they reached no output since the pressure notice was retired. The five one-line `commands/` files that only invoked the same-named skill were deleted (`/crabshell:save-memory` and the rest are served by the skills; `install-codex.md` stays). Two over-specified checks were loosened: a fixed passed-count in the manifest and a test-name pattern in `verify-cross-runtime.js`.
- **Version checklist:** run `claude plugin validate .` and `claude plugin validate .claude-plugin/plugin.json`.
- **Tests:** `_test-compaction-skills.js`, `_test-memory-loading.js`, `_test-rule-wording.js`; tests that pinned removed state or old wording were updated with contract-change comments.

## [21.131.0] - 2026-09-24

### feat: one INDEX row reader; ticket checks that fire on real rows; workflow calls must name the workflow

- **One reader for INDEX rows** (`scripts/core/index-rows.js`). The skills write the ID cell as `[[slug|ID]]` and Obsidian tables escape other links as `[[slug\|ID]]`; a plain `split('|')` cut both apart, so every check that read a row's ID or status was silently off on real INDEX files (they have used wikilinks since the April migration). `log-guard`, the prompt-time ticket status reminder, the lint ghost check, the migration's INDEX lookup and the compaction context now share the reader; the compaction context lists active documents by bare ID.
- **log-guard now checks what a ticket actually records.** A ticket cannot be marked `done` while its Execution Results still hold template text (`(placeholder` or `(pending)` with only empty sub-headings), or `verified` while any result section does. It reads the document the row links to, so a draft sharing an ID prefix is not mistaken for it.
  - **Removed — the work-log length rule** (a terminal status needed a log entry over 30 characters). It had been inactive since the wikilink migration; replayed on this repository it would have blocked 162 of 602 real transitions (plans 64, tickets 68, hotfixes 21), including the ticketing cascade, because results live in the result sections. With the new check, 7 of 602 are blocked — each a ticket marked verified with empty result sections.
  - **Removed — the previous-cycle check**, which read `prevPlanId` from the regressing state; nothing wrote it, so it never ran.
  - Plans, discussions, investigations and hotfixes are no longer checked here: a plan becomes done through the ticketing cascade, a discussion concludes through its final report.
- **A document skill call moves a regressing workflow only when it names the workflow.** `/discussing`, `/planning` and `/ticketing` count for the workflow's phase and owner only when their arguments name its discussion or plan (`D001_T001` names `D001`; `D0012` does not). Before, another session's `/ticketing D050 "x"` moved this workflow to execution and took ownership; only `/discussing` was checked. The first discussing phase (no discussion ID yet) still advances without arguments.
- **Ticketing wording.** Rule 13 decides by the ticket's parent only (the model cannot see its session ID). A new ticket INDEX names its last column `Parent` (Claude template and the Codex document tool); existing INDEX files keep theirs.
- **Scripts that change a project no longer run when loaded.** `migrate-obsidian.js` and `lint-obsidian.js` run only when executed (`require.main === module`); `migrate-obsidian` exports `lookupIndexEntry`. While this release was being written, a test that loaded `migrate-obsidian.js` ran the Obsidian migration on this repository's own documents (IDs in prose became links; five draft files got frontmatter, which was removed again).
- **Tests:** `_test-index-rows.js` (rows copied from this repository's INDEX files; each consumer; unfinished-section rules). `_test-log-guard.js` drops the unit tests of the removed functions and rewrites six integration tests for the new contract; `_test-d-parent-tickets.js` adds the phase cases A2 and A4–A9; `_test-d-t-skills.js` adds Rule 13 and the INDEX header; `_test-counter.js` and `_test-session-isolation.js` pass the workflow name with the skill call.

## [21.130.0] - 2026-09-24

### feat: documents are D (the discussion carries the plan) → T; retired guards removed

- **Discussion-parent tickets.** A ticket can name a discussion as its parent: `D001_T001` (the new default), alongside `P001_T001` for existing plans.
  - The ticket ID shape is defined once (`TICKET_PARENT_SOURCE`, `TICKET_ID_SOURCE` in `constants.js`, `utils.ticketDocPattern()`); `verify-guard`, `regressing-guard`, `log-guard` and the Codex document tool derive it. Before, a `D###_T###` ticket was skipped by these guards without an error.
  - The Codex document tool takes `--parent=D001` (or `P001`; `--plan` still works) and rejects a missing or malformed parent without writing a file.
  - A discussion that parents tickets is never concluded by the ticketing cascade; it concludes with its final report. Existing plans keep the old cascade.
- **Regressing without plan documents.** Each cycle's plan is a `Cycle N plan` entry in the discussion log (intent, context, scope, steps, analysis, intent check), recorded with `/discussing`; tickets are created with `/ticketing D###`. The `/discussing` call ends the planning phase (`advancePhase` now accepts it; `/planning` still does for sessions using plans). Ticket numbers continue across cycles; the state file's `ticketIds` and the cycle entries record which ticket belongs to which cycle. For discussion-based cycles no hook enforces the plan-quality gate — it is the skill's rule.
- **No new P or H documents.** `/planning` and `/hotfix` now direct new work to the discussion (one-pass work is a discussion with one ticket) and keep their update modes for existing documents (`/planning P001`, `/hotfix H001`). Existing P and H documents stay readable and searchable. Claude and Codex skills, the rules (`Workflows`, `Documents` lines) and the manuals are updated.
- **Retired code deleted (user decision):** `sycophancy-guard.js`, `pressure-guard.js`, `scope-guard.js`, `regressing-loop-guard.js` (unwired since v21.107–113), `_v013-cycle1-check.js`, and the ten tests that only exercised them. Git history keeps them. The declared checks go from 97 to 89 (the new tests included).
- **Independent review fixes:** another session's `/discussing` (for example a one-pass record) no longer moves this workflow's phase or takes it over — only a call naming the workflow's discussion counts; the Codex document tool refuses a parent that does not exist; worker scope and workflow outcomes for discussion-based cycles come from the ticket's Scope and the discussion's Convergence Criteria instead of `<not available>`; the ticketing skill adds only this workflow's tickets to the cycle, and its plan cascade never concludes an active regressing discussion or one that parents its own tickets; a one-pass discussion is concluded when its ticket is verified.
- **Known, left for the next cycle:** the work-log check in `log-guard` and the prompt-time ticket status reminder do not parse wikilink INDEX rows (pre-existing, affects both parents); the previous-cycle completion check depends on a `prevPlanId` nothing writes.
- **Tests:** `_test-d-parent-tickets.js` (each guard, the Codex tool and the phase change on P and D parents), `_test-d-t-skills.js` (skill instructions for both hosts and the rules).

## [21.129.0] - 2026-09-24

### feat: --changed ignores files whose time moved but content did not

- **A revert, a `git checkout` or a branch switch no longer makes `--changed` run everything.** The load map now stores each checked file's content hash (recorded files, every test file, the manifest and the runner). A file whose time moved past its recorded time is hashed, and when the content matches the map it is not a change. Maps written by older runners keep the time rule. Measured here: `scripts/codex-docs.js` edited and restored with `git checkout` — the next `--changed` still selects 24 of 97 checks for a `scripts/search-docs.js` change, and the repository's own selection check (R14) runs without rebuilding the map; the decision takes about 0.16 s.
- **Installed files, documented.** Both hosts copy the whole plugin folder; with this marketplace's `"source": "./"` there is no exclude list, so tests and fixtures ship (about 38% of tracked bytes; they never run in hooks). The user manual lists the distributions that could leave them out.
- **Tests:** `_test-changed-runner.js` R29–R31 (same-content rewrite of a recorded file, a test file and the manifest; a map without hashes keeps the time rule). R10 and R28 now make real edits, since a moved time alone is no longer an edit.

## [21.128.0] - 2026-09-24

### feat: --changed stays selective while a session runs

- **`run-verify.js --changed` no longer falls back to running everything because a session keeps writing runtime files.** When deciding whether the load map is out of date, recorded files that git ignores (for example `.crabshell/memory/*`) are skipped — they can never appear in the change list. The manifest, the runner and the test files are still checked, even in projects that ignore their whole `.crabshell` folder. Without git nothing is skipped.
  - Measured on this repository with a fresh map and hooks writing four memory files afterwards: a `scripts/codex-docs.js` change runs 26 of 97 checks in 96 s (the full run takes about 193 s); `scripts/counter.js` selects 35, `scripts/search-docs.js` 24, a Codex skill document 3.
  - Blind spot, documented in the verifying skill: a check whose input is an ignored file is not re-selected when that file changes. Run the full set before a release (unchanged rule).
- **One definition of "regressing state is stale":** `isRegressingStale` in `regressing-state.js`. Each caller keeps its answer for a missing or unreadable time — recovery and workflow context report it as stale, the lifecycle diagnostic and the prompt reminder stay quiet.
- This repository ignores `*.bak` backups, so local backups no longer enter the change list.
- **Tests:** `_test-changed-runner.js` R24–R28 (ignored file changed after the map; control before it; no git; no commits; a project ignoring `.crabshell` still reruns everything on a manifest edit), `_test-regressing-stale.js`.

## [21.127.0] - 2026-09-24

### feat: shorter prompt context, rules aligned with user brevity, one definition per shared value

- **Commit gate no longer dead-ends.** A project whose manifest has entries but no `tools.test` (and no package.json `test`) could never unlock a commit, because single entries do not unlock it. The block reason now says to declare a full check as `tools.test` (`node .crabshell/verification/run-verify.js`) or a package.json `test` script. Codex uses the same gate.
- **Rules:**
  - One advisor line: when an advisor tool is available, call it before committing to an approach and before declaring done; not every turn.
  - Three rules that contradicted common brevity rules are unified: one light banter line per reply that adds no length (still a directive, not a permission); "Keep it short, but never drop a required fact" replaces "Accuracy outranks brevity"; bullets max 4 per group, tables only when the user asks.
- **Per-prompt context is 1,021 characters shorter.** UserPromptSubmit no longer repeats the project description (`## Project Concept`); SessionStart (and compaction recovery) loads it as the project overview, and SubagentStart still gives it to workers. Measured on this repository: question prompt 2,935 → 1,914 characters, execution prompt 3,731 → 2,710.
- **One definition per shared value (hardcoding restraint):**
  - `constants.js` has one document-type table (`DOC_TYPES`: folder, ID prefix, title, skill, INDEX columns, and flags naming the features that cover each folder). The docs guard, doc watchdog, INDEX log guard, Obsidian lint and migration, document search, the Codex document tool, compaction recovery and the regressing phase detector derive their folder or skill lists from it. Coverage is unchanged, checked folder by folder; the only visible change is that a blocked hotfix write now names the `hotfix` skill.
  - Durations of a minute or more are named constants (`SKILL_ACTIVE_TTL_MS`, `REGRESSING_STALE_MS`, `SESSION_STATE_MAX_AGE_MS`).
  - Literals that retyped a constant (`.crabshell`, `logbook.md`, `memory-index.json`, `regressing-state.json`, `doc-watchdog.json`, `.summary.json`, `delta_temp.txt`) use the constant. Eleven constants nothing read are removed, as are four per-folder constants the table replaces.
  - JSON state goes through `utils.readJsonOrDefault` (now strips a byte-order mark) and the atomic `utils.writeJson`.
  - The document-skill flag has one owner, `core/skill-flag.js` (set, read, clear, path check); it has no load-time side effects, so any hook can require it.
  - The 16 hand-written lock acquire/release sites use `tryWithMemoryIndex` / `tryWithMemoryRotation` (`core/memory-lock.js`), which skip instead of throwing when another process holds the lock — the same fail-open behavior each site had, including the longer SessionEnd wait and the prompt hook's read-without-lock fallback.
- **Review fixes:** the Codex document tool rejects inherited object names (`constructor`, `toString`) as unknown commands instead of crashing, and document search breaks score ties by file path, so the order no longer depends on folder scan order.
- **Tests:** `_test-single-source.js` (one definition per shared value, scanned over shipped scripts minus retired ones), `_test-rules-and-injection.js` (rules in CLAUDE.md and the AGENTS.md conversion; where the project description is injected), gate cases G9–G11.

## [21.126.0] - 2026-09-24

### feat: verification runs what changed; only the project's own checks unlock commits

- **Every test file is a declared check.**
  - The manifest's `discover` entry runs one check per `scripts/_test-*.js`. Before, the declared checks named 22 of 75 test files; now all 77 run (71 discovered, 6 explicit entries with their own arguments).
  - A discovery rule that matches nothing fails with `matched no files`.
  - Every `exclude` needs a reason.
  - Explicit entries keep their own arguments, and the files they already run are not discovered twice.
  - The rule pulls in the tests of retired guard scripts, which pass. They stay until the retired-code decision is made.
- **`run-verify.js --changed` runs only the checks your change touches.**
  - A passing full run writes `test-map.json` beside the manifest.
  - For every check, the map records the files and folders it requires, reads, lists, copies or opens. This includes child processes: the tracer re-attaches even when a test builds a fresh environment or its own `NODE_OPTIONS`. It also records path strings in the test file and the files its assertions read.
  - `--changed` reads the working tree against HEAD, with renames listed by both paths and untracked files included. `--files a,b` names the files instead, and `--dry-run` prints the selection.
  - It runs everything when:
    - a file matches `changed.global` (here `hooks/*.json`, `scripts/constants.js`, `scripts/utils.js`, the plugin manifests) or the defaults (package files, the manifest, the runner);
    - there is no map;
    - any recorded file changed after the map was written;
    - a changed non-prose file is not in the map;
    - nothing changed.
  - A failing full run keeps the previous map.
  - Measured on this repository: a `scripts/counter.js` change selects 33 of 94 checks, `scripts/web-guard.js` 25, `codex-skills/discussing/SKILL.md` 3, `hooks/hooks.json` all.
- **Commit gate:**
  - Only the project's required checks unlock a commit: manifest `tools` commands (`test`, the new `changed`) and package.json `test`.
  - Passing a single manifest entry is still evidence for that entry. It no longer unlocks a commit, and starting one no longer re-locks a verified tree.
  - Another session's interrupt no longer turns a single-entry pass into a verified tree.
- **Fresh clones:**
  - `check-pipeline-wiring.js` and `wiring-contract.json` are tracked.
  - V009 checks that the version files agree instead of naming a version.
  - In a clean checkout of this release (no `.crabshell/memory`, no map), the declared checks passed 94/94 with no missing-file failures.
- **Verifying skill:** documents `discover`, `tools.changed`, `changed.global`, `--changed`, the load map, the fallback rules and the remaining blind spots.
- **Found by running every test:** `_test-command-observation.js` could not run inside the declared runner (nested-run guard inherited); fixed.
- **Independent review:**
  - It found 9 ways a failing check could be skipped. All are fixed, each with a case that fails on the earlier code. The cases in `_test-changed-runner.js`:
    - a test's own `NODE_OPTIONS`;
    - file copies;
    - dependency drift;
    - renames;
    - a document added to a listed folder;
    - an empty change set;
    - files read only by assertions;
    - maps written by failing runs;
    - file-URL reads.
  - It also found the interrupt and re-lock gate issues (`_test-gate-required-checks.js` G7, G8).
- **Tests:** `_test-changed-runner.js` (30), `_test-gate-required-checks.js` (8). Expectations changed with the contract in `_test-command-observation.js`: a single entry keeps the gate armed.
- **Remaining limits:**
  - Reads by non-Node processes and paths computed from data a check never touches are invisible to the map. Releases that change a version file always run everything.
  - Editing a test, the manifest or the runner makes the next `--changed` run everything until a full run rebuilds the map.
  - The native-host evidence folder keeps growing under `.crabshell/verification/`.
  - `scripts/_v013-cycle1-check.js` still fails and is outside the discovery rule (not named `_test-*`); its deletion is an open question.

## [21.125.0] - 2026-09-24

### feat: guards block only real risks; Claude hooks run one process per event

- **Path guard blocks writes, not reads.**
  - A Bash command is blocked only when it would write into another project's `.crabshell` folder. Writes include:
    - redirects;
    - `rm`/`mv`/`mkdir`/`touch`/`tee` and similar;
    - the destination of `cp`/`rsync`/`ln`/`cp -t`;
    - `sed -i`/`perl -i`;
    - `find -delete` or `-exec rm`;
    - `… | xargs rm`;
    - `tar -x`/`-c`, `curl -o`, `dd of=`;
    - `powershell`/`cmd` strings;
    - `$(…)` and backticks;
    - code given to `node -e`/`python -c`/heredocs when that code writes the path or runs a writing command.
  - Reading another project's `.crabshell` is allowed, and the model is told it is not this project's memory. This covers `cat`, the `cp` source and the Read/Grep/Glob tools. The plugin's own `~/.crabshell/config.json` gets no notice.
  - Never blocked:
    - mentions in prose, grep patterns and sed scripts;
    - heredoc bodies given to non-interpreters;
    - comments;
    - paths under the OS temp folder, including Git Bash `/tmp`;
    - paths built from a variable the command does not define;
    - relative paths.
  - Variables assigned in the same command and for-loop items are resolved.
  - Git Bash `/c/…` paths, doubled backslashes in code and a bare `.crabshell` folder name are recognized. On Windows the folder name is matched without case, so `.CRABSHELL` is now also blocked (new).
  - Logbook in-place edits, logbook shrinking and direct skill-flag writes stay blocked.
  - The Bash analysis lives in `scripts/core/shell-writes.js`.
- **doc-watchdog counts only edits inside the project.** It uses the commit gate's source-file definition, so `hooks.json`, `package.json` and other non-prose files now count as code edits too. Its five-edit warning now reaches the model (`hookSpecificOutput.additionalContext`).
- **web-guard counts only search servers this project can use:** user-wide servers, this project's entry in `~/.claude.json`, and `.mcp.json`. Provider names must be whole words of the server name. `search` alone no longer counts, so `codebase-search` and `example-docs` are not web search servers.
- **One Claude process per hook event.**
  - `hooks/hooks.json` starts `scripts/adapters/claude/pre-tool-use.js` for PreToolUse (Bash, Write, Edit, WebFetch, WebSearch; timeout 90 s) and `scripts/adapters/claude/post-tool-use.js` for PostToolUse and PostToolUseFailure.
  - One tool call now starts this many processes: Edit 10 → 2, Bash 6 → 2, Read 3 → 1. Measured medians: Edit 240 → 189 ms, Bash 188 → 186 ms, Read 153 → 96 ms.
  - Each guard loads and runs inside its own try/catch, so a guard that fails is skipped and the rest still decide. All guards run even after one denies, which keeps side effects such as recording a declared check's start. verify-guard is skipped once another guard has denied, because it only runs the declared checks and records nothing.
  - Denials use exit 0 with `permissionDecision: "deny"`. Anything a module prints while the checks run goes to stderr, so stdout stays one JSON object.
  - Read/Grep/Glob have no PreToolUse hook. The other-project notice arrives after the read.
  - skill-tracker and doc-watchdog's recorder now run inline instead of as async hooks, so the skill flag is set before the next tool call.
  - The Stop hook runs doc-watchdog's check in-process instead of starting a child process.
  - Each guard script still runs alone and exports its evaluation function.
- **Claude compaction hooks removed.** Claude PreCompact and PostCompact output never reached the model. PostCompact's effects now run when the session restarts after compaction (SessionStart `compact`): the pressure notice is re-injected on the next prompt, and the compaction is logged. The shared function moved to `scripts/core/post-compact-effects.js`. Codex keeps both hooks.
- `codex-doctor` probes the Codex adapter with a write (never run), since reads are now allowed.
- **Tests:**
  - `_test-restriction-controls.js` (24): each lifted restriction is paired with a write that must stay blocked.
  - `_test-hook-wiring-cost.js` (10).
  - `_test-claude-dispatcher-parity.js` (13): old separate guards compared with the dispatcher. Intentional changes are listed in its header.
  - `_test-claude-dispatchers.js` (16).
  - `_test-path-guard.js` grew to 173, including 41 cases from an independent review.
  - Expectations changed with the contract: `_test-path-guard.js` (reads now get a notice), `_test-codex-hook-contract.js`, `_test-counter.js`, `_test-cross-runtime-parent-completion.js`, `_test-legacy-orchestration-retirement.js`.
- **Remaining limits:**
  - Write/Edit tool calls into another project's `.crabshell` are still not checked.
  - The guard cannot know values from earlier commands (`cd other && rm .crabshell/x`, `path.join`).
  - The PowerShell tool is not guarded.
  - A guard that hangs cancels every guard's decision at the 90 s timeout. A timed-out PreToolUse does not block the tool.
  - The parity test's old side uses the current scripts. A HEAD-based comparison of 21 cases was run once by review.
  - `_v013-cycle1-check.js` still fails.
  - The manifest lists tests one by one.

## [21.124.0] - 2026-09-24

### feat: concurrent sessions keep their own memory and decisions; SessionStart memory fits the host limit

- Session memory is per session. The L1 read position, the save-interval counter (`memory/session-state/<first 8 characters of session_id>/`) and the delta watermark (`memory-index.json` `sessionDelta`) belong to one session, so two sessions in one project no longer duplicate or drop each other's L1 entries, suppress each other's L1 update, or trigger each other's saves. Each queued delta block names its session. A session that ends records its full-transcript position, so `--resume` continues without duplicates. Sessions that started before this release fall back to the last committed project-wide watermark once. Payloads without a session id keep the previous project-wide behavior.
- Incremental L1 refinement no longer drops the first new transcript line at a line boundary (this lost one line per save even in a single session) and holds back a trailing line that is still being written; offsets are byte-exact.
- File locks carry an owner token (`pid:token`), wait briefly for a live holder, take over only a dead or stale owner's lock — one process at a time — and release only their own lock. `core/state-lock.js` uses the same lock. Lock statistics count failed attempts as `skipCount`; `contendedCount` counts only real contention. A stale lock that cannot be removed ends in a timely skip instead of spinning.
- The commit gate is scoped to the shared working tree: another session's Read no longer clears an unverified edit. Prose, stylesheets and images do not arm the gate or invalidate a passing check; code, configuration and unknown files do. A project with no check configuration gets advice (Claude and Codex both pass it to the model) instead of a permanent block; a configuration with no runnable single command blocks with its own reason. A byte-order mark in the manifest is accepted. A check launched in the background (`backgroundTaskId`) is not a passing check. An interrupt invalidates only the interrupted session's checks. Reads no longer rewrite the verification state.
- Completion control keeps one entry per session in `completion-control.json` (schemaVersion 2; the previous flat file is read as its owner's entry). Another session's prompt no longer erases a pending child claim; payloads without a session id use their own entry. The SessionStart recovery record shows only the current session's record. A regressing run records its owning session (the session that runs its next skill takes over after `/clear` or a relaunch); another session's run does not make this session continue, while this session's own worklogs still do. Background-task notifications are not treated as the user's request.
- The document skill flag is per session with no 15-minute expiry; it is cleared when the session compacts or ends, so long skills can keep writing their own documents while another session cannot borrow the flag.
- SessionStart memory is assembled within a 9,500-character budget by priority (overview, active workflow, own recovery record, newest memory first, then summaries and the document digest), below Claude Code's 10,000-character inline limit (larger output reaches the model only as a 2,000-character preview).
- Tests: `_test-multisession-memory.js` (20), `_test-session-isolation.js` (30), `_test-session-start-budget.js` (9) with a shared `scripts/testlib/hook-harness.js`; each independent-review defect has a regression case that fails on the pre-fix code. Four existing tests no longer write the live repository state (`_test-fail-open-edge-cases.js` runs against a temporary copy of `scripts/`). Tests whose expectations changed with the contract: `_test-counter.js`, `_test-memory-rotation.js`, `_test-session-end-intent.js`, `_test-recovery-checkpoint.js`.
- Remaining limits: parallel hooks of the same session (parallel tools, subagents share the parent session id) can lose a counter increment, which only delays a save; session ids shorter than 8 characters use the project-wide mode; if SessionEnd cannot get the memory lock within 800 ms that session's last entries wait for no later extraction (its position is still recorded, so no duplicates); an older plugin version writing `completion-control.json` concurrently replaces the per-session entries; a subagent's own check (`agent_id`) still counts as parent evidence; `skills/status` reads only the legacy skill flag; Claude Stop continuation rarely engages because the last user-type transcript line is usually a tool result; `_v013-cycle1-check.js` still fails; 30 of 51 manifest entries need gitignored wiring files and fail on a fresh clone; `moc-digest.md` is stale.

## [21.123.0] - 2026-09-05

### feat: native failure evidence, recoverable memory finalization, and interrupted-work recovery

- Capture raw hook input only when `CRABSHELL_HOOK_CAPTURE_DIR` is enabled, with separate provenance metadata and project-local storage boundaries. Added actual Claude and Codex CLI input fixtures, including native Codex Interrupt.
- Wire Claude `PostToolUseFailure` and record declared-check starts. Codex output-only results use the matching completed transcript command's explicit exit code, bound to its session, turn, invocation and working directory. Per-check history and serialized state writes reject duplicate, superseded and interrupted results while preserving unresolved independent failures.
- Apply shared check state to the Codex commit gate. Ordinary non-check shell observations avoid whole-project scans; content identity still catches same-size/same-mtime edits, new untracked inputs and verification configuration changes.
- Remove contradictory blanket tool prohibitions and unavailable Codex memory-skill calls. Keep scoped request guidance and core rules across prompts and compaction; correct Korean inspection-question classification.
- Prepare fixed delta input before summarization and finalize append, timestamp advancement, flags and owned-file cleanup with one command. New queued input survives finalization; completed append retries do not duplicate the saved entry. Legacy append remains available outside an active prepared job.
- Preserve bounded request/check/unfinished-state recovery in existing completion state. Native Codex Interrupt and explicit stop requests invalidate passing evidence; old results cannot resume interrupted work. Recovery context records past observations without granting execution permission.
- Add capture, result ordering, memory transaction, guidance and recovery regressions. Preserve full command output from native Windows/Linux matrix runs for diagnosing future intermittent failures.
- Verification scope: real CLI execution and hook delivery were driven with fixed local API responses; model reasoning quality and Codex desktop-app behavior were not evaluated. Arbitrary partial disk writes, forced termination without a hook, and the previously unexplained intermittent fixture failure remain outside the guarantees.

## [21.122.0] - 2026-09-05

### feat: reliable verification evidence, shared project descriptions, and portable Codex document skills

- Verification commands now come from the project's manifest and package test configuration. Quoted test names and compound shell commands cannot masquerade as a declared check; explicit failures, interrupted/running results, and applicable entry assertions are respected.
- Claude's captured successful `PostToolUse` Bash output is accepted without an artificial exit-code field. Explicit codes take priority; Codex retains its separate explicit-code requirement. Captured success/failure fixtures and regression tests preserve this distinction, and Claude's Codex handoff guidance requests captured hook payloads.
- Both completion adapters observe `Bash|Write|Edit`; Codex shell `cmd` arguments are normalized. Parent evidence is tied to current project contents. Later edits invalidate it, unchanged content preserves it, and one result reuses a single content fingerprint instead of scanning twice.
- Project description setter/getter/list and both hosts' context readers use `.crabshell/project.md`. Legacy-only `.crabshell/memory/project.md` is copied exclusively to the canonical path; both existing files are preserved on conflict, and explicit replacement backs up the canonical file.
- Seven Codex document skills ship launchers that resolve the shared source CLI from the installed skill directory and require an absolute `--project-dir`. Consumer projects no longer need Crabshell's source scripts.
- Added command-observation, captured-payload, project-memory, and consumer-document regression suites; extended both-host completion coverage, including actual content changes and duplicate-read prevention.
- Remaining limits: Claude `PostToolUseFailure` is not wired; actual Codex result-field capture and the earlier intermittent concurrent fixture failure remain follow-up work. Content scans still cover the configured project traversal on subsequent events; this release does not claim an overall latency reduction or complete host parity.

## [21.121.0] - 2026-09-02

### feat: D116 — pipeline wiring probe in the verifying skill; arch-explorer as optional documentation
- User's request: when verifying, use the RobinTech skills (arch-explorer, code-wiki) if installed to catch a dead or disconnected pipeline.
- Baseline design (map edge → `fileExists` + `fileContains`) was refuted by the GPT review and confirmed against source: `counter.js` appears twice in hooks.json (PostToolUse `check`, SessionEnd `final`), so deleting one still passes a whole-file `includes`; `[CRABSHELL_DELTA]` appears 3× in inject-rules.js and 4× in the memory-delta skill, so renaming the live emit site still passes; and a regenerated map drops a deleted hop, so the map alone can never catch a deletion. Parsing the map's HTML `MODEL` object was rejected (no schema version; regex breaks on nested braces; eval would run document code).
- New `skills/verifying/scripts/check-pipeline-wiring.js` (Node built-ins only). `discover` derives candidate hops from `hooks/hooks.json` (event / matcher / script / args), `[CRABSHELL_*]` trigger tokens found inside JS string literals under `scripts/` and inside `skills/*/SKILL.md` sections, and `agents/*.md` frontmatter names referenced by skills. `check --contract` validates a **parent-approved** `wiring-contract.json` against the current source: hook entry present with the same event/matcher/args, script exists and passes `node --check`, trigger token present on both producer and consumer sides, agent frontmatter name matches. `--completeness` fails on any hook command, agent file, or token that is neither approved nor listed under `ignore`. Output is one JSON line `{passed, checked, discovered, failures[]}`, exit 0/1/2. `--hooks <path>` runs the check against a fixture copy so a mutation test never touches the live hooks.json.
- `skills/verifying/SKILL.md`: Create Step 1 gains "refresh wiring"; new Step 2a — (i) optional `arch-explorer:build` map at `.crabshell/verification/architecture/` with three recorded states (`generated` / `unavailable` / `generation-failed`), documentation and coverage hint only, never parsed, never decides pass/fail; (ii) discover → parent approves → contract; (iii) one `structural` manifest entry per approved hop (`--hop <id>`) plus one completeness entry. Run Step 2b gains the wiring-failure paragraph (source broke an approved hop → fix source; hop deliberately removed → update contract and say so; map staleness is never a wiring FAIL). Update mode `/verifying wiring`; Step 6 copies the probe next to the runner; Rules 11 (external skills optional, absence recorded never fatal) and 12 (contract approved by the parent, never copied from discovery).
- code-wiki deferred: pre-release v0.1.1, commands hardcode `python3` (absent on Windows), pip deps, committed `wiki/` at the repo root, and its lint detects stale docs rather than broken wiring. robin-cloud-onboarding not applicable (Crabshell has nothing to deploy).
- Locks: `scripts/_test-check-pipeline-wiring.js` — 9 subprocess cases on a tmpdir fixture (discover, pass, deleted hook → `hook-entry-missing` with the original bytes unchanged, producer-only token rename, agent name mismatch, completeness, unknown hop, malformed contract, absolute path rejected). This repo's manifest carries V017–V043 (21 hooks + 3 triggers + 2 agents + completeness); runner 42/42 PASS; sensitivity proof: removing `SessionEnd → counter.js final` from a fixture copy yields `passed:false` / `hook-entry-missing`.
- Implementation by Codex (GPT) under a parent brief; the parent re-ran the test file, the runner, and the mutation proof. Manifest V009 literal → 21.121.0 (the D114 IA-G leftover is unchanged).

## [21.120.0] - 2026-08-13

### feat: closing verdict — long output must end with per-item state, because the CLI shows the end first
- User's observation: in the CLI they read the **last** paragraph first, especially when output is long — the terminal lands at the bottom. A message whose conclusion sits only at the top, trailing off into detail, reads as "so did it happen or not?".
- User's format request: reports must land as 했습니다 / 하고 있습니다 / 할 겁니다 — an explicit state per item, never implied.
- `RULES` Simple Communication: the last paragraph is now the **verdict** — each work item's state (done, in progress, or not started) plus the user's next action. This closing verdict is the one permitted restatement (the mid-body repeated-conclusions cut stays).
- `COMPRESSED_CHECKLIST`: new line "End with the verdict …" so the requirement reaches every turn.
- Locks: verdict states + CLI end-first rationale in `_test-inject-rules.js`; verdict states in `_test-shared-context.js`. CLAUDE.md re-synced, AGENTS.md regenerated.

## [21.119.0] - 2026-08-12

### feat: term discipline + banter restored to a directive
- User showed a status report from another Crabshell project: twenty-odd technical terms and internal experiment IDs dumped with zero explanation. The existing clause ("unpack each technical term once") did not survive contact with that density — when unpacking everything is impossible, the model skips unpacking instead of cutting terms.
- `RULES` Simple Communication term clause rewritten as a decision rule: use only the terms the reader needs and state each one's plain meaning at first appearance; **if unpacking every term you used would bloat the answer, you are using too many terms**; internal codenames and IDs mean nothing to the reader — say what they refer to. (비유 금지 unchanged — the user wants the thing explained, not compared.)
- `COMPRESSED_CHECKLIST` slot-order line now carries "each technical term unpacked at first use".
- **Banter regression found and fixed.** The user asked whether the joke instruction still works. Audit: the original rule said "**mix in** light internet-community banter (깐족 유머) so the work is fun to read" — a directive. The v21.115.0 rewrite demoted it to "is welcome" — a permission. Permissions get ignored while directives get followed (I085's own finding), and banter output died accordingly. Restored to the directive form, with a negative lock so the permission form cannot come back.
- Locks: too-many-terms rule + codename clause + banter directive (and not-permission) in `_test-inject-rules.js`; unpacked-at-first-use in `_test-shared-context.js`. CLAUDE.md re-synced, AGENTS.md regenerated.

## [21.118.0] - 2026-08-12

### feat: spoken-register clause — the style itself lives in the plugin, not in a session promise
- User's point: "I'll speak plainly from now on" dies with the session. The only thing that persists is what the plugin injects, so the register has to be in the injected rule. The existing Simple Communication rule fixed structure (slot order, keep/cut lists, bullet caps, term unpacking) but said nothing about the register — so slot-compliant answers still came out as report prose ("결정적 검사", noun-stacked sentences).
- `scripts/inject-rules.js` `RULES` Simple Communication: added `Write it the way you would say it aloud to the user — spoken register, not report prose.`
- `scripts/shared-context.js` `COMPRESSED_CHECKLIST`: the slot-order line now carries `spoken register rather than report prose`.
- One keyword lock added on each surface. CLAUDE.md re-synced, AGENTS.md regenerated.
- Not added: any checker. Style is not a thing to verify mechanically — the user called that out as over-engineering. The rule states the wanted register; that is the whole change.

## [21.117.0] - 2026-08-12

### feat: D115 — verification *method* now reaches every turn, not just verifying-skill turns
- v21.116.0 fixed `skills/verifying/SKILL.md`, but that document is only read when a verification tool is being built or run. Ordinary implementation and test-editing turns never load it — and those are exactly the turns where a value-copying check gets written. The injected rules still said only "verify", never "how".
- Merged the two instruction drafts produced by I086 (Opus+tavily K-1, Codex GPT G-1) rather than concatenating them; Codex did the sentence-level merge and the three judgment calls, recorded in `.crabshell/discussion/D115-gpt-merge-draft.md`.
- `scripts/inject-rules.js` `RULES` → `### VERIFICATION` rewritten (4 sentences, 818 chars, up from 5 sentences / 327 chars):
  - Match the method to the claim — execute the most direct practical surface to claim behavior; inspect the artifact and say the check was static to claim structure.
  - Predict → execute → compare, and assert structures, invariants, and relations that survive the next release; derive changing values from their source; reserve exact literals for values whose spelling is itself the contract.
  - On failure, decide *before editing* whether the code broke an unchanged contract, the approved contract changed, or the check itself was wrong — then state which, and report the failure if none of the three is defensible.
  - `"M of N passed"` chat report and the `verifying`-skill fallback are preserved unchanged.
- `scripts/shared-context.js` `COMPRESSED_CHECKLIST` synced with the same four ideas in one 276-char line, so the per-turn summary no longer carries only the P/O/G ritual.
- **Judgment calls (Codex, with reasons in D115):**
  - *Mutation / fault-injection sensitivity check* — **excluded** from per-turn rules. High value for new verifiers and high-risk paths, but designing and safely injecting a representative fault on every task would cost more than the work being verified. Belongs in the skill's optional high-risk procedure.
  - *I085 (specify the wanted form, no prohibition lists) vs I086 Agent 1 (positive+hard-prohibition mix scored best)* — **I085 wins.** The mixed-prompt observation is an ImpossibleBench measurement on the GPT-5 / Claude Opus 4.1 generation about cheating on impossible tasks; I086's own cross-review already rejected it for generation, topic, and remedy mismatch. Final text is pure directive: `execute and observe`, `derive`, `decide before editing`, `state which` — and `reserve literals for exact contracts` instead of "don't use literals".
  - *Division of labor* — manifest authoring, assertion kinds, portable command shape, runner install, timeouts, the detailed P/O/G table, and the 4:1 statistic stay skill-only. Four ideas are per-turn because a turn that edits an ordinary test never invokes the skill.
- Tests: the new guidance is asserted **on the hook's actual emitted `additionalContext`** via the existing subprocess test, not on the module constant — a constant existing does not prove the hook emits it. Plus three checklist assertions. `_test-inject-rules.js` 115/115, `_test-shared-context.js` 18/18, 58/58 test files, verification manifest 15/15.
- **Limitation, recorded deliberately:** no current-generation measurement of this instruction's effect exists. The 5–12%p figures in the literature come from an older model generation and a different task, and cannot be extrapolated here. Real effect requires before/after comparison on the same task set with independent grading.

## [21.116.0] - 2026-08-12

### feat: D114/I086 verifying skill — stop copying answers into the verifier
- Problem (user's own framing): build a verifier, `123 → abc`, hand-write `1-a, 2-b, 3-c`; bump the version so `123 → bcd`; hand-edit the verifier to `1-b, 2-c, 3-d`. The expected answer was copied into the verifier, so every release forces a verifier edit. Measured here: the version literal in the manifest was hand-edited three times in one day, and a release that changed three rule sentences required editing five test assertions.
- **Scope is the skill, not this repo's manifest.** `skills/verifying/SKILL.md` is what tells the model how to build verification tools in *any* project; the local manifest is just one thing it produced. Fixing the manifest would fix one project, fixing the skill fixes the behavior.
- Investigation [[I086]] (Opus+tavily / Codex GPT / local census, independent convergence on 5 points, 0 conflicts) established that the deciding axis is **not** runtime-vs-static but **whether a value was copied**. A static check that derives its expectation from an authoritative source survives releases; a runtime check that locks a full stdout snapshot does not.
- `skills/verifying/SKILL.md` Step 5 now opens with two mandatory questions before any entry is written:
  - **Q1 — what kind of claim is this?** Table mapping claim type → `behavioral` / `structural` / `manual`, with the failure mode named: a structural check standing in for a behavioral claim. `grep 'process.exit(0)'` does not verify fail-open; injecting a malformed input and observing the exit code does.
  - **Q2 — will this expected value change next release?** Four-row substitution table: version literal → cross-file agreement via `jsonMatches`; passing-test count → discovered > 0 and failures == 0; full printed text → required shape; one input/output pair → a relation across two runs.
- The worked example entry was rewritten from `{"kind":"jsonEquals","pointer":"/result","equals":"expected"}` — which demonstrated value-copying — to an invariant (`stdoutJsonEquals /passed = true`) plus a cross-file `jsonMatches`. **The example is the instruction**: per I085, format-specified guidance is what actually gets followed.
- Exact literals are explicitly kept legitimate where the spelling itself is the contract — protocol event names, JSON property names, CLI flags, command keywords (Pact's request-exact / response-loose distinction). Descriptive prose is not a contract and must not be locked.
- New Run-mode **Step 2b**: when an entry fails, classify before touching anything — approved-and-unchanged contract (fix the code), deliberately changed contract (edit the verifier and say so in the report), or incidental copied output (rewrite the assertion). Notes the ~4:1 code-defect-to-obsolete-test ratio so "fix the verifier" stays the named exception rather than the reflex.
- Rules list extended 6 → 10: match method to claim; never write down a value the next release will change; a failing entry means the code is wrong until shown otherwise; discover targets instead of listing them (assert `discovered > 0`, never a hardcoded count — xUnit "Lost Tests").
- Also guides against release-note prose in the `ia` field, which goes stale and forces edits that prove nothing.
- Verified by execution, not by reading: the skill's example entry was extracted from the markdown, dropped into a throwaway project with a stub probe script, and run through the real `run-verify.js` — `PASS: 1 / FAIL: 0`. This caught two defects in the draft (a `jsonMatches` shape that did not match the runner's `actual`/`expected` signature, and a `"behavioral|structural|manual"` placeholder the validator rejects).
- No behavior change to hooks, scripts, or the local manifest's entries.

## [21.115.1] - 2026-08-12

### fix: drop the document routing from the P/O/G rule — it was never part of the problem
- v21.115.0 moved the P/O/G table "to the D/P/T/I/H document". That destination was invented, not derived: the I085 research says to specify a fixed output slot, and says nothing about where a table should be filed. The actual complaint was that the table takes up the screen, so the table simply should not be printed — it needs no new home. Pulling the document system into a rule about report length also dragged an acronym most work never touches into every injected turn.
- `scripts/inject-rules.js` `RULES` VERIFICATION → `The chat report is "M of N passed" plus the failed items — no table, no list of passing items, no raw observations.` Nothing about documents.
- `scripts/shared-context.js` `COMPRESSED_CHECKLIST` matched to the same sentence.
- Verification depth is unchanged; only what reaches the screen changed.
- Tests: assertions retargeted to the no-table wording, plus two negative locks — RULES must not route the table anywhere, and the checklist must not mention `D/P/T/I/H` at all. `_test-inject-rules.js` 115/115, `_test-shared-context.js` 17/17. CLAUDE.md re-synced, AGENTS.md regenerated.

## [21.115.0] - 2026-08-11

### feat: I085 response-format replacement — P/O/G table to documents, slot-order chat contract
- Background (I085): the user reported persistent verbosity. Root cause was inside Crabshell's own injected rules — `RULES` carried four format-specified rules that expand output (P/O/G table with an exact column layout, evidence citation, failure reporting, approach-change narration) against one format-free rule that compresses it ("keep it short"). The specified format wins.
- Two independent research passes (Opus+tavily on plain-language/readability/cognitive-load/Korean standards; Codex GPT on IFEval verifiable instructions and LLM output-length control) converged on five findings. The decisive one: **format-specified rules are followed, abstract adjectives are not.** OpenAI's model guide warns that `Be concise`/`Keep it short` can over-shorten and says to specify what to *preserve*; Anthropic's guide notes Opus 5 does not reliably shorten visible output from `effort` alone. Exact-count instructions score poorly (ChatGPT exact word count 0.41, sentence count 0.38 — EMNLP 2023), and few-shot makes counting *worse* (0.41 → 0.37).
- Conclusion: the long format was **replaced, not deleted**. Deleting a format-specified rule leaves a format vacuum and the model reverts to its verbose default.
- `scripts/inject-rules.js` `RULES`:
  - **Simple Communication** — replaced "conclusion first … keep it short" with a slot contract: `[conclusion] → [evidence] → [critical exception] → [next action]`, first sentence is the direct answer (no greeting/background/restatement), keep-vs-cut list on shortening (keep conclusion, required facts, critical exceptions, next action; cut intro, work-process narration, repeated conclusions, ceremonial closings), bullets only for 3+ parallel items with max 4 per group (Cowan 2001 focus of attention ≈4, not Miller's 7±2), one term unpacked per sentence, and an explicit **accuracy outranks brevity** clause (EMNLP 2025: prompt length limits can degrade reasoning accuracy).
  - **VERIFICATION** — the `| Item | Prediction | Observation | Gap |` table now goes in the D/P/T/I/H document, not in chat. Chat report is `"M of N passed"` plus failed items only; listing passing items or raw observations is out.
  - **WORKING RULES** — failure reporting limited to blocked tasks; mistakes already recovered from are no longer narrated (they do not change the user's next action).
- `scripts/shared-context.js` `COMPRESSED_CHECKLIST` (injected every UserPromptSubmit + SubagentStart) synced to the same two changes, so the per-turn summary stops re-injecting the retired format.
- Tests: `_test-inject-rules.js` 115/115 (3 keyword anchors retargeted to the slot order, 2 new locks for table routing and blocked-only failure reporting), `_test-shared-context.js` 17/17 (2 new locks), `_test-cross-runtime-first-turn.js` 1/1.
- `CLAUDE.md` re-synced via `syncRulesToClaudeMd`; `AGENTS.md` regenerated via `claude-to-agents.js --force`.
- Not done deliberately: no new output-length guard hook. v21.113.0 retired the behavioral guards (sycophancy/pressure/scope) on I083 R4/R5 grounds; a length-policing hook repeats that pattern. Counting belongs in a post-hoc checker, not a runtime block.

## [21.114.0] - 2026-08-09

### feat: I084 web-guard — raw-source enforcement for WebFetch/WebSearch
- Background (I084): Anthropic's own tools reference documents that built-in WebFetch converts the page and runs a "small, fast model" over it — the main model usually receives that model's answer, not the page ("lossy by design"); community reports show hallucinated citations in research. WebSearch returns summarized results with weak source attribution.
- New `scripts/web-guard.js` (PreToolUse, `WebFetch|WebSearch`):
  - **WebFetch → always blocked** (exit 2) with a URL-substituted, ready-to-run fallback ladder: `trafilatura -u "<url>" --markdown --links` → `curl -fsSL "https://r.jina.ai/<url>"` (keyless, JS pages) → plain `curl`. Blocking is safe because every fallback works with zero setup.
  - **WebSearch → conditionally blocked**: blocked with a redirect only when a configured search MCP (tavily/brave/exa/serper/…) is found in `~/.claude.json` (incl. per-project entries) or project `.mcp.json`. Without one, the call is **allowed** with an injected warning ("snippets are pointers — fetch each source before citing") so a machine with no search alternative never loses search entirely.
  - Modes via `webGuard` in `.crabshell/memory/config.json`: `block` (default) / `warn` (never blocks, warnings only — also the escape hatch for Bash-less subagents that only have WebFetch) / `off`.
  - URL sanitization before embedding in suggested commands; `CRABSHELL_BACKGROUND` bypass; fail-open (exit 0) on every internal error.
- `skills/investigating/SKILL.md` Step 5 Work Agent 1: replaced the literal "(WebSearch/WebFetch)" tool prescription with the raw-source ladder (search MCP first, snippets as pointers only, trafilatura → r.jina.ai → curl for reading; never cite a snippet or WebFetch summary as evidence).
- `hooks/hooks.json`: new PreToolUse entry `WebFetch|WebSearch` → `web-guard.js`.
- Tests: `scripts/_test-web-guard.js` — 14 subprocess/unit tests (default block, URL-substituted message, conditional WebSearch block vs warn-through, warn/off modes, unrelated-tool passthrough, fail-open on garbage stdin and missing user config, background bypass, sanitizeUrl, findSearchMcp, evaluateWebGuard). 14/14 green.

## [21.113.2] - 2026-08-05

### fix: H022 — "do it" classification + memory-index lost-update race (unlocked writers)
- `core/turn-intent.js`: question pattern `do` → `do(?!\s+it\b)` — the imperative "do it" was misclassified as a question ("do you…" interrogatives still match).
- **Real production race fixed**: `init.js` memory-index setup rewrote the whole file unconditionally WITHOUT the index lock on every run — a late-starting hook instance clobbered concurrent RMW counter updates with its stale snapshot. Now writes only when a default field is actually missing, under the index lock (busy → next run). The memory→logbook migration index write is likewise lock-guarded.
- `utils.writeJson`: per-process temp filename (`.{pid}.tmp`) — the shared `.tmp` path let one process rename another's half-written JSON into place (torn reads: "Unexpected end of JSON input"); rename retried 4× with backoff before a last-resort direct write.
- Tests: classification updated to the post-D111 question class (30/30 + new "do you think it works" case); race test uses an execution-intent prompt (non-execution turns are read-only by design), counts fail-open write errors, and captures child stderr to files (Windows pipes drop trailing lines on fast exit). Race suite: ~40% flaky → 12 consecutive clean runs. Full battery 46 files + manifest 15/15 green.

## [21.113.1] - 2026-08-05

### feat: pin the Simple Communication style (user-specified)
- `RULES` **Simple Communication** principle now spells out the wanted style instead of a vague humor clause: keep it short, unpack every technical term in plain language, 비유 금지 (explain the thing itself, not through comparisons), and mix in light internet-community banter (깐족 유머) — never at the user's expense, never as padding. User's own spec: "용어를 풀어서 간단명료하게, 인터넷 유머 감성의 말투로".
- Synced to CLAUDE.md; AGENTS.md regenerated. Keyword-anchor tests unchanged (113/113, shared-context 15/15) — the analogy-zero-count lock survives because the ban is written in Korean.

## [21.113.0] - 2026-08-05

### feat: D113 harness diet phase 2 (I083) — injection compression, behavioral guard retirement, 3-field ending removal
- **Per-turn injection ~55% cut (I083 R2)**: `COMPRESSED_CHECKLIST` 11-item checklist → 4 bullets; Turn Contract 6 bullets → 3; typical question-turn injection measured 4,878 → 2,308 chars (~1,220 → ~577 tok). `CODEX_DELEGATION` now injected on Claude-host execution turns only.
- **RULES/CLAUDE.md ~63% cut (I083 R3)**: `RULES` constant 10,121 → 3,753 chars (~2,530 → ~940 tok). Enumerated sections retired (SCOPE DEFINITIONS, PROHIBITED PATTERNS 1–9, L1–L4 taxonomy, REQUIREMENTS list) in favor of short principles + the Anthropic-validated grounding instruction ("audit each claim against a tool result from this session"). CLAUDE.md synced; AGENTS.md regenerated.
- **Pressure model-exposure removed (I083 R4)**: `PRESSURE_L1/L2/L3` texts and the still-active reminder no longer injected; `pressure-guard.js` unwired from PreToolUse. Counters remain as user-facing telemetry; `봉인해제`/`UNLEASH` still resets them.
- **Behavioral guards retired (I083 R5)**: `sycophancy-guard.js` (PreToolUse + Stop dispatch) and `scope-guard.js` (Stop dispatch) unwired — anti-sycophancy is trained into Sonnet 4.5+ models and Anthropic removed its own anti-sycophancy prompt text; scope preservation stays as a RULES principle. Scripts remain on disk for re-wiring if regression is observed. Deterministic guards (path, docs, log, verify, commit-gate, doc-watchdog, completion-controller) are untouched — 8 blocking guards remain.
- **Per-response 3-field ending removed (I083 R8, user-approved)**: `RESPONSE_CONTRACT`/`[의도][이해][설명]` block and its validator deleted from `first-turn-context.js`.
- **investigating skill fan-out relaxed (I083 R7)**: multi-agent and cross-review are now risk-based options instead of mandatory minimums.
- Tests updated to the new contracts: inject-rules 113/113, feedback-detection 38/38, shared-context 15/15, cross-runtime-first-turn 11/11 (+ execution-turn delegation gating test), parent-completion 7/7, native-hosts matrix OK×3, verification manifest 15/15. Known pre-existing failures (also failing at v21.112.0 HEAD): `_test-inject-rules-classification.js`, `_test-inject-rules-race.js` — recorded in D113 for separate follow-up.

## [21.112.0] - 2026-08-05

### feat: D113 harness diet phase 1 (I083) — PreCompact cap, drift fixes, light-workflow → hotfix unification
- **PreCompact bounded (I083 defect fix)**: `scripts/pre-compact.js` active-docs listing capped — newest 5 per doc type + 4,000-char total cap + `...and N more` overflow line. Measured on this repo: 65,820 chars (~16,455 tok) → ~3,200 chars (~800 tok). Also fixed table-row parsing to handle wikilink cells (`[[slug|ID]]`, escaped and unescaped) — status columns were previously misread as titles, so concluded docs were counted as active (583 "active" → real 55).
- **Doc drift fixes (I083 R9)**: `.crabshell/project.md` "Six guard hooks"→"Eleven", "16 skills"→"20" (this text is injected every prompt and every subagent spawn); `ARCHITECTURE.md` token figures unified to measured values (RULES ~2,530 tok / COMPRESSED_CHECKLIST ~380 tok; the two sections previously contradicted each other at ~1,400 vs ~5,000); Project Concept injection documented as 20 lines/1,000 chars matching actual code.
- **light-workflow retired, hotfix unified (user decision, D113)**: `skills/light-workflow/` and `codex-skills/light-workflow/` deleted; hotfix SKILL.md scope broadened to any directly-performed one-pass work (both hosts); `RULES` workflow lines rewritten to hotfix/regressing two-mode selection (synced to CLAUDE.md); `docs-guard.js`/`skill-tracker.js` skill lists updated; `codex-docs.js` `light-workflow` alias removed (`worklog` command kept for backward compatibility); `_test-orchestration-defaults.js` tests 6/7 repointed (legacy worklog engine + hotfix host parity + retirement check); `run-orchestration-corpus.js` CURRENT policy reads hotfix SKILL.md. Read-side worklog support in `core/workflow-context.js` intentionally kept so in-flight W docs from older installs still restore.
- **Stale-state closure**: `W017` (in-progress since v21.73.0) closed — it was re-injected as an "Active Crabshell Workflow" this session; observed live and recorded in I083 as evidence for the workflow-TTL follow-up (Phase 2 A2).

## [21.111.1] - 2026-08-02

### feat: humor clause in the Simple Communication principle
- `scripts/inject-rules.js` — the `RULES` **Simple Communication** principle gains a fifth property: `(e) write with a sense of humor`. Injected into every `UserPromptSubmit` context on both hosts, so user-facing explanations stay plain-spoken without reading like a compliance memo.
- Existing keyword-anchor tests (`_test-inject-rules.js` tests 23) still pass — the four original property keywords (`reader's words`, `lead with the conclusion`, `concrete`/`abstract`, `self-coined`) are unchanged.

## [21.111.0] - 2026-07-29

### feat: Claude-host Codex delegation guidance injection
- New `CODEX_DELEGATION` constant in `scripts/inject-rules.js` — a compact `## Codex Delegation` block appended to every Claude-host `UserPromptSubmit` context: when to use `/codex:rescue` (stuck, second opinion, large handoff), latest-model example (`--model gpt-5.6-sol`), project-root launch rule (cwd keys job registry/resume/sandbox scope), prompt-carried constraints (Codex inherits no CLAUDE.md/hooks), completion re-verification ("Task started" ≠ done), and OS quirks (Windows sandbox git `dubious ownership` → one-time `git config --global --add safe.directory <repo>`; Linux AppArmor userns restriction blocks the bwrap sandbox).
- Host-gated injection: the Codex adapter (`options.host === 'codex'`) does not receive the block — delegating to Codex from the Codex host would be circular.
- `scripts/_test-cross-runtime-first-turn.js` parity test updated: Claude context must equal Codex context plus exactly the `CODEX_DELEGATION` block.
- Guidance content grounded in live Windows verification (codex-cli 0.146.0): companion task end-to-end run, restricted-token sandbox exec/write-deny/workspace-write tests, and the `safe.directory` fix reproduced via `GIT_CONFIG_GLOBAL`.

## [21.110.2] - 2026-07-28

### fix: make every Codex hook launcher fail open
- Wrapped all nine Codex lifecycle launchers, for both `command` and `commandWindows`, in a Promise rejection boundary so adapter load failures and rejected `main()` calls exit 0 instead of surfacing `PreToolUse` / `PostToolUse hook failed`.
- Strengthened `validateCodexHookConfig()` to reject hook commands that omit the fail-open boundary.
- Added direct Windows regression coverage for a missing adapter and a rejecting adapter while preserving every existing native hook output contract.
- Synced Claude/Codex plugin manifests, release documentation, and the verification manifest to v21.110.2.

## [21.110.1] - 2026-07-28

### fix: restore intent-independent pressure bailout
- Fixed the v21.107.0 regression that detected `봉인해제` / `UNLEASH` but skipped the reset because bare bailout prompts were classified as `default` rather than `execution`.
- `scripts/inject-rules.js` now treats an explicit bailout keyword as an authorized state mutation before the question/execution gate, acquires the index lock, resets and persists all pressure counters at zero, and does not immediately increment `decayCounter`.
- Ordinary questions remain read-only. New `_test-bailout-main.js` executes the real shared `main()` path for both bailout keywords plus a non-bailout question (25 assertions).
- Synced Claude/Codex plugin manifests, release documentation, and the verification manifest to v21.110.1.

## [21.110.0] - 2026-07-24

### feat: goal-driven regressing continuation + v21.107.0 Stop-consolidation audit
- Audit result: compared pre/post-v21.107.0 `hooks/hooks.json` wiring — the Stop consolidation preserved every other hook; the only change was retiring the direct `regressing-loop-guard.js` Stop owner (codified in `_test-legacy-orchestration-retirement.js`). A live sandbox probe confirmed `completion-controller.js` still blocks stop on execution-authorized turns while `regressing-state.json` is active and allows question turns, so bounded continuation survived the consolidation.
- Regressing continuation is now goal-driven: `skills/regressing/SKILL.md` Step 2.6 prints a ready-to-paste `/goal` handoff (host goal mode: Claude Code 2.1.139+, Codex CLI 0.128.0+) so the host's evaluator keeps the session running until the D's `## Convergence Criteria` are met or the cycle cap is reached. Step 2 now requires measurable, document-verifiable convergence criteria; starting goal mode remains the user's choice and cycles continue autonomously without it.
- `skills/discussing/SKILL.md`: the regressing auto-fill for Convergence Criteria no longer uses the subjective "devil's advocate finds no new issues" wording — criteria derive from IA items with explicit verification methods plus "Final Report written and D status: concluded", so the goal evaluator can judge them by reading the D document.
- `codex-skills/regressing/SKILL.md`: same goal-mode handoff (step 1b) and measurable-criteria requirement for Codex.
- Docs sync: STRUCTURE.md Hook Flow 3.5 rewritten to the completion-controller single-owner Stop path; ARCHITECTURE.md, USER-MANUAL.md, and the CLAUDE.md guard baseline updated to the goal-driven continuation wording. `regressing-loop-guard.js` stays unwired as a compatibility/test source.

## [21.109.0] - 2026-07-23

### feat: single-overwrite .bak backup rule
- Changed the non-git-file backup rule from "backup (.bak) before modifying" to "overwrite single backup (`<file>.bak`) right before modifying — one .bak per file, never accumulate old backups" in `scripts/inject-rules.js` ADDITIONAL RULES (source of truth, synced to CLAUDE.md every prompt) and `CLAUDE.md`.
- Regenerated `AGENTS.md` via `scripts/claude-to-agents.js --force` so Codex receives the same rule; its single `AGENTS.md.bak` was refreshed beforehand per the new rule.
- Behavioral effect: editing a git-untracked file refreshes one `<file>.bak` immediately before each update instead of accumulating stale backups.

## [21.108.0] - 2026-07-20

### feat: restore the shared intent/understanding/explanation response ending
- Restored one mandatory trailing `[의도]` -> `[이해]` -> `[설명]` block through `scripts/core/first-turn-context.js`, so Claude Code and Codex receive the exact same instruction from their own native `UserPromptSubmit` hooks.
- Kept the response body natural and concise: each trailing field is one short summary line in the user's words, `[이해]` names any remaining gap, and `[설명]` is concrete and easy to understand without default analogy or caveman-style fragments.
- Retained the v21.105.0 internal task contract and all v21.107.0 native lifecycle behavior. No Claude hook was removed or replaced; Claude-specific SessionEnd, pressure/sycophancy, and memory behavior remain intact, while Codex keeps its nine synchronous native events.
- Added positive and mutation regressions for missing, renamed, reordered, misplaced, divergent, and hard-to-read response contracts. Isolated installed-plugin checks exercise both Claude and Codex prompt hooks without question-time project writes.
- Exercised the connected cross-runtime suites and clean-profile Windows/Linux native host matrix before synchronizing manifests and current documentation to v21.108.0.

## [21.107.0] - 2026-07-20

### feat: native Claude Code and Codex harness parity
- Added one shared first-turn contract and native Codex `UserPromptSubmit`; questions stay read-only while execution prompts authorize lifecycle work.
- Added shared read-only SessionStart memory/workflow recovery, PreCompact/PostCompact recovery, task-specific SubagentStart context, PostToolUse parent evidence, and bounded Stop/SubagentStop completion control through host-native adapters.
- Preserved Claude Code's existing execution lifecycle, pressure/sycophancy guards, SessionEnd saving, compaction effects, and rule synchronization; Codex never launches or requires Claude Code.
- Added alternating Claude→Codex→Claude memory continuity, restart-safe D/P/T/W workflow recovery, independent false-done rejection, and one sequential mutation-based cross-runtime verifier.
- Added clean-profile Windows/Linux Claude Code CLI and Codex CLI smoke coverage. Codex desktop app remains separately `not-directly-exercised` until a direct app run is available.
- Expanded `crabshell:status` into a live cross-runtime doctor with installed, activated, trusted, behavior-verified, degraded, drifted, and unsupported states derived from CLI/plugin/cache/hook probes rather than a version table.
- Replaced four direct Claude Stop owners with `completion-controller.js`, which retains the existing Claude sycophancy/doc-watchdog/scope checks behind one state owner; removed no Claude feature.
- Fixed Codex Windows hook commands by resolving plugin paths inside Node instead of using PowerShell-incompatible `%PLUGIN_ROOT%` expansion.

## [21.106.1] - 2026-07-19

### docs: remove stale pre-Cycle-3 architecture statements
- Corrected current ARCHITECTURE/STRUCTURE/USER-MANUAL text that still described fixed parallel-WA enforcement and verifier/agent-count hooks as pending or Claude-only after their v21.106.0 retirement.
- Replaced Cycle 1/3 transitional wording with the current host boundary: Codex has one deterministic native PreToolUse path guard; fixed-count, role-collapse, and behavior-verifier surfaces are absent from both runtimes.
- Synchronized the documentation patch version through plugin metadata, public document headers/version tables, and verification manifest V009.

## [21.106.0] - 2026-07-19

### feat: D110 Cycle 3 — portable behavioral verification and legacy orchestration retirement
- Replaced substring-based verification with one schema-v2 runner source shared by the verifying skill and local `.crabshell/verification/run-verify.js`. Commands are repo-relative objects; pass/fail depends on exit codes, structured assertions, and forbidden-path snapshots rather than stdout containing `PASS`.
- Added direct mutation coverage for paths containing spaces, PASS-only wrong behavior, wrong execution order, hardcoded output after authoritative-source perturbation, forbidden side effects, absolute paths, and missing behavioral contracts. `verify-guard.js` now requires a structured behavioral contract.
- Removed fixed WA/RA counting and parent-write delegation gates from active hooks and workflows. The parent owns implementation, reference fidelity, decisive execution, side-effect checks, and completion; delegation is optional and risk-based.
- Retired 19 legacy verifier/count/role files, including `behavior-verifier.js`, its prompt/test cluster, `wa-count-pretool.js`, and `role-collapse-guard.js`, after disabled A/B and caller-zero evidence. Existing `behavior-verifier-state.json`, `verifier.lock`, and `wa-count.json` files are left untouched and ignored.
- Retained `regressing-loop-guard.js` as the sole regressing continuation owner, plus `post-compact.js`, `install-codex.js`, shared memory formats, and path/document/destructive safety guards.
- Updated Claude/Codex documentation, release metadata, and verification manifest for the v21.106.0 architecture. No external profile/cache migration is required.

## [21.105.0] - 2026-07-19

### feat: D110 Cycle 2 — parent-owned orchestration defaults and live behavioral corpus
- Added a single eight-field internal task contract (`original_request`, `required_outcomes`, `non_goals`, `named_references`, `allowed_changes`, `forbidden_side_effects`, `observable_success`, `blocking_unknowns`) to shared prompt context and W worklogs. User questions are limited to destructive/irreversible actions, outside-workspace changes, external installation, and product decisions that project evidence cannot resolve.
- Reworked Claude and Codex light-workflow instructions to five stages: understand internally, inspect, implement, verify behavior, and report. Delegation is optional and bounded; explore/review workers are read-only, workers do not fan out, and the parent owns named references, the final diff, direct execution evidence, forbidden-side-effect checks, and completion.
- Removed the always-visible `SKELETON_3FIELD`, fixed response markers, file/agent-count workflow selection, and automatic light-workflow Work/Review pairing. `role-collapse-guard.js` now permits parent source writes during light-workflow while preserving the existing regressing boundary for Cycle 3.
- Retained `behavior-verifier.js` and its state keys dormant for compatibility, but retired the prompt's presentation audit. `auditVerdict.formGameDetected` is fixed false and semantic alignment follows task/frame fidelity rather than marker presence.
- Added `scripts/core/orchestration-policy.js`, deterministic policy tests, and a disposable live Codex A/B corpus. The corpus observes non-blocking action, destructive-action questions, named-reference perturbation, actual JSONL command exit for false-done rejection, and before/after workspace hashes; baseline legacy behavior is compared with current natural risk-based behavior.
- Memory schemas, native Codex packaging/hooks/doctor/wrappers from Cycle 1, Claude automatic memory behavior, and the legacy installer remain compatible. Whole verification-runner replacement and legacy deletion remain D110 Cycle 3 work.

## [21.104.0] - 2026-07-19

### feat: D110 Cycle 1 — Codex-native packaging, hooks, doctor, and portable memory skills
- Added repo-native `.agents/plugins/marketplace.json`; `.codex-plugin/plugin.json` now explicitly selects `hooks/codex-hooks.json`, preventing Codex from default-loading Claude's `hooks/hooks.json`.
- Added a deterministic native `PreToolUse` adapter using Codex's `hookSpecificOutput.permissionDecision="deny"` contract. Shared path-policy logic now lives in `scripts/core/path-policy.js`; the existing Claude wrapper keeps its prior block JSON and exit behavior.
- Added `scripts/codex-doctor.js` and the bundled Codex `status` skill. Doctor queries the live CLI/app-server for features, plugin source/cache, skills, hook source/hash/trust, and probes plugin-data writes plus native hook output without a hardcoded Codex version table.
- Bundled load/save/search/status wrappers inside Codex skills so installed-cache skills work from a different consumer project. Fixed Codex memory load to read the authoritative `.crabshell/project.md` while preserving existing logbook/index/rotated-summary formats.
- Added official host-contract fixtures and direct regressions for Codex hook output, clean marketplace install, paths containing spaces, fresh-session skill resolution, trust/hash drift, installed skill execution, and manual memory preservation.
- `scripts/install-codex.js` and `/crabshell:install-codex` remain available as legacy/development bridges; no legacy files were removed in this cycle. Claude automatic hooks and memory behavior remain unchanged.

## [21.103.0] - 2026-06-11

### fix: WA/RA classifier description-only + remove light-workflow single-WA Stop block (W028)
- `scripts/counter.js` `classifyAgent`: rewritten to classify from `description` field ONLY. Prompt bodies routinely contain verification-related words (file paths like `.crabshell/verification/manifest.json`, "verify your work with tests" instructions required by workflow skills), which caused nearly every WA to be misclassified as RA (observed: real 5 WA / 5 RA session recorded as waCount=1 / raCount=9). Explicit role prefix convention (`WA:` / `RA:` description prefix) wins unconditionally; description-keyword fallback uses RA_PATTERNS (`review agent`, `reviewer`, `review`, `verification`, `verify`, `검증`, `리뷰`). The `prompt` field is NO LONGER read in `classifyAgent`. Introduced v21.52.0 (b4d3933).
- `scripts/regressing-loop-guard.js`: deleted `if (isLightWorkflowActive() && waCount === 1)` block (~L143-152 incl. comment). The "minimum 2 parallel WAs" rule does not exist in light-workflow SKILL.md (which requires 1:1 WA:RA pairing). Introduced v21.52.0 (b4d3933). The regressing `waCount===1` block (≥2 parallel WAs, regressing-only) is retained unchanged.
- `scripts/_test-wa-count-enforcement.js`: TC1-TC8 rewritten from prompt-based to description-based fixtures; TC13 updated from "block condition true" to "NO block (lw single-WA block removed)" + structural assertion that removed branch is absent from source.
- Root cause: both defects introduced together in commit b4d3933 (v21.52.0).

## [21.102.0] - 2026-06-11

### feat: I079 R1 — replace 7-field skeleton with 3-field caveman style (W027)
- `scripts/inject-rules.js`: `SKELETON_7FIELD` constant replaced with `SKELETON_3FIELD`. Removed 4 self-check fields: `[검증]`, `[논리]`, `[동조화 및 일관성]`, `[완결 충동]` (I079: zero substantive catches in recorded ring buffer; Fable 5 reasoning-echo guidance — these fields echoed reasoning already present in the response body without adding signal; ~250-360 tok/turn + output cost recovered). Renamed `[쉬운 설명]` → `[설명]`. Caveman-terse one-line style per field. `COMPRESSED_CHECKLIST` and response-body rules unchanged.
- `scripts/_test-d107-cycle1-inject-enhancement.js`: markers array updated to 3-field `['[의도]', '[이해]', '[설명]']`; case-1 name/comments updated from "5-field" to "3-field".
- `scripts/_test-format-clause-detection.js`: `CURRENT_MARKERS` updated to 3 markers; fixture updated to 3-field; header comment and test names updated from "7-field" to "3-field"; test 4 updated from "7-marker" to "3-marker".
- `prompts/behavior-verifier-prompt.md`: §0.5 description updated (`SKELETON_7FIELD`→`SKELETON_3FIELD`, 7-field→3-field); marker table reduced to 3 rows; per-field content rules table reduced to 3 rows (removed [검증][논리][동조화 및 일관성][완결 충동] rows); pseudocode `<7`/`==7` → `<3`/`==3`; §1 format-markers sub-clause updated to 3 markers `[의도]/[이해]/[설명]`. Component retained dormant for reversibility.
- `.crabshell/verification/manifest.json`: V012 command updated to 3 markers `['[의도]','[이해]','[설명]']`; AC-6 version check updated `v==='21.101.0'` → `v==='21.102.0'`.
- User-approved product decision. CLAUDE.md / COMPRESSED_CHECKLIST / other guards unchanged.

## v21.101.0 - 2026-06-04

### fix: I078 Tier-1 source cleanup (5 fixes)
- `scripts/load-memory.js`: `getUnreflectedL1Content()` read `entry.content`, but refined L1 assistant entries are written by `refine-raw.js` as `{role,text}` with no `content` field — the "Unreflected from Last Session" SessionStart section was permanently empty. Changed to `entry.text`. Verified against the newest L1 file: surfaces 9 entries (was 0).
- `scripts/verification-sequence.js`: the PostToolUse `record` path flipped `EDITED→TESTED` on test EXECUTION regardless of pass/fail, so a FAILED test cleared the git-commit gate. Added `isToolFailure(tool_response)` (checks `exitCode!=0` / `is_error` / `interrupted` / "Exit code N"); a failing test now keeps the gate armed. No new hook needed — a non-zero-exit Bash command fires `PostToolUse` (confirmed against the official hooks docs), not `PostToolUseFailure`. `_test-verification-sequence.js`: +5 cases, 35/35 PASS.
- `skills/search-docs/SKILL.md`: scope advertised `D/P/T/I/W` but `search-docs.js` indexes 7 dirs incl. `knowledge`/`hotfix`. Updated to `D/P/T/I/H/W/K` + the directory list.
- `skills/lint/SKILL.md`: removed the stale "implemented in T002 / cannot run until T002 complete" refusal branch (`lint-obsidian.js` exists and runs); defer to the generic Rule 4.
- `commands/{load,save,search,clear}-memory.md`: converted to skill-delegating stubs (matching `status.md`), dropping the hardcoded non-existent `~/.claude/plugins/cache/...` path (source-first violation) and raw `rm -rf`.
- Verification: full `_test-*.js` sweep 52/52 files PASS. Source of changes: local investigation I078 (census + latest-CC-features research).

## v21.100.0 - 2026-05-28

### feat: disable behavior-verifier (감시자) Stop hook dispatch
- `hooks/hooks.json`: removed the `behavior-verifier.js` Stop hook entry. No `[CRABSHELL_BEHAVIOR_VERIFY]` sentinel is written, so the verifier sub-agent is never dispatched in any install.
- Rationale (Opus 4.8 model-upgrade audit per CLAUDE.md): the recorded verdict ring buffer (8 entries) caught only format-marker (7-field skeleton) absences — zero substantive UVLS / memory-feedback / scope-expansion failures. The verifier dispatched an Opus background sub-agent on every substantive turn for every install; its only demonstrated value (skeleton presence) is already enforced independently by the per-turn `SKELETON_7FIELD` injection in `inject-rules.js`.
- Retained dormant (not deleted, reversible): `scripts/behavior-verifier.js`, the `inject-rules.js` consumer block, `prompts/behavior-verifier-prompt.md`, the verdict/ring-buffer state schema, and all related tests. Re-enable by restoring the Stop hook entry in `hooks/hooks.json`.
- Unchanged: `SKELETON_7FIELD` format injection, and all other guard hooks (sycophancy, pressure, verify, docs, log, scope, path, verification-sequence, regressing-loop).

## v21.99.6 - 2026-05-20

### fix: remove Edit→Grep cycle gate from verification-sequence
- `scripts/verification-sequence.js`: removed Gate 1 (edit-grep cycle detection) — incomplete detection (only tracked Bash grep, not built-in Grep tool), hard block at threshold 3 created deadlocks in projects without test suites, and the behavior is already covered by VERIFICATION-FIRST prompt rules.
- Removed: `isGrepOnFile()` function, `editGrepCycleCount` state field, grep cycle counter in record mode.
- Kept: Gate 2 (git commit without test), all record logic for edit/test tracking.
- `scripts/_test-verification-sequence.js`: converted 7 source-file-detection tests from gate-based (Gate 1 block) to record-based (state transition), removed 3 edit-grep cycle tests. 30/30 PASS.

## v21.99.5 - 2026-05-12

### fix: restore UNDERSTANDING-FIRST gap definition
- `scripts/inject-rules.js` UNDERSTANDING-FIRST: restored "(externally, not internally)", gap identification step, and `Understanding = gap between intent and model is closed` definition lost during RULES compression (v21.9.0 → v21.78.0).
- `scripts/inject-rules.js` `SKELETON_7FIELD` [이해] field: expanded from `본인 해석 + 불확실 항목` to `본인 해석 + 사용자 의도와의 gap 식별. 이해 = gap이 닫힌 상태`.
- `CLAUDE.md` UNDERSTANDING-FIRST: synced with inject-rules.js.
- `prompts/behavior-verifier-prompt.md` [이해] content rule: now requires model's own interpretation of user intent + gap identification, not just uncertainty list.
- Verification: `node --check inject-rules.js` PASS; `_test-d107-cycle1-inject-enhancement.js` 6/6 PASS; `_test-d107-cycle2-verifier-audit.js` 5/5 PASS.

## v21.99.4 - 2026-05-05

### fix: behavior-verifier self-dispatch loop guard (I077/H018)
- `scripts/behavior-verifier.js`: added `isVerifierMetaTurn()` early-exit before writing `behavior-verifier-state.json` `status='pending'`. It detects verifier-specific result/completion/status turns (`Verifier 결과`, `Behavior verifier background`, `4축 ALL PASS`, `semanticAlignment=true`, `trivial bypass`, `verifier dispatch agentId`) only when paired with idle/meta/task-notification context, so the verifier no longer verifies its own PASS/status echo.
- The guard is intentionally narrow: ordinary non-verifier `<task-notification>` turns remain eligible for verifier coverage.
- `scripts/_test-trigger-model.js`: added I077 regression cases 8-10 for verifier result echo skip, verifier task-notification completion skip, and regular task-notification FIRE preservation.
- Verification: `_test-trigger-model.js` 10/10 PASS; full `_test-*.js` sweep 52/52 PASS; full manifest 35/35 PASS. See local docs `I077` and `H018`.

## v21.99.3 - 2026-05-05

### fix: latest release risk cleanup (I076/W026)
- `hooks/hooks.json`: changed all 26 hook commands from Git Bash `find-node.sh` launcher form to direct `node "${CLAUDE_PLUGIN_ROOT}/scripts/*.js"` execution. This removes the Windows process fan-out risk seen when every hook shells through Git Bash.
- `scripts/find-node.sh`: retained as fallback utility and hardened Windows path handling (`/mnt/c/Program Files/...`, guarded `${PROGRAMFILES:-}` / `${ProgramFiles:-}`) so WSL-style fallback no longer trips on unbound variables.
- `.claude-plugin/marketplace.json`: synced marketplace plugin version with source plugin metadata.
- `.crabshell/verification/manifest.json`: V010/V019/V020 no longer depend on shell-only `grep`/`tail`; V012 now checks the current 7 Korean format markers instead of stale v21.82 marker sets; AC-6 synced to v21.99.3.
- Regression tests updated for current behavior: format-marker schema, D108 context-length cleanup, feedback carry-over, behavior-verifier count, UVLS+audit verdict marker, and verifier prompt byte budget.
- Documentation updated for direct Node hook execution, current 7-field verifier marker rules, and v21.99.3 version rows.

## v21.99.2 - 2026-05-05

### fix: 7-field skeleton 가독성 — 필드 사이 빈 줄 + 사용자 대면 필드 (의도/이해/쉬운 설명) 하단 배치 (H016, H017)
- `scripts/inject-rules.js` `SKELETON_7FIELD` (L311-L325): 각 [field]: 사이 빈 줄 1개 추가 + 압축 지시 1줄 (H016). 7개 필드를 4+3 그룹으로 재배치 — [검증]/[논리]/[동조화 및 일관성]/[완결 충동]을 위로, [의도]/[이해]/[쉬운 설명]을 하단으로 (H017).
- 사용자 직접 피드백: "readability issue 뭐 어떻게 안됨?" + "move summary fields to bottom". 7-field skeleton의 두 목적 (자기점검 + 사용자 transparency) 중 transparency 측면 회복.
- `_test-d107-cycle1-inject-enhancement.js` 6/6 PASS (회귀 0). cycle2-verifier-audit token budget overflow + format-clause-detection 3 fail은 stash 전후 동일 측정 = pre-existing tech debt, 별도 D 후속.

## v21.99.1 - 2026-05-05

### fix: D109 cycle 2 — argv[2] flag guard + V012/V022 regex tightening (P154_T001)
- `.crabshell/verification/run-verify.js` `parseArgs()`: `-f`/`--flat` and all dash-prefixed flags excluded from `targetId` capture (`startsWith('-')`). Fixes MEDIUM finding from cycle 1 where `--flat` was captured as entry id, producing empty entries array.
- `scripts/verify-classify.js` (+ `.crabshell/verification/verify-classify.js` sibling): `assertion-fail` regex extended with `^FAIL:|\nFAIL:` (V012 line-start FAIL marker) and `Command failed:.*\.exe.*_test-[\w.-]+\.js` (V022 node execSync wrapper); data-drift order preserved. `unknown` ratio 40% → 0%, `[VERIFY] WARN` eliminated.
- `scripts/_test-verify-classify.js`: 15-case / 31-assertion coverage including V012/V022/V008-style/data-drift-order + `parseArgs()` argv[2] arg-path tests (cases 11-15). All PASS, exit 0.
- Version-bump operational follow-through: `plugin.json` (×2), CHANGELOG, doc headers (ARCHITECTURE.md, STRUCTURE.md, USER-MANUAL.md), version-history table rows, manifest AC-6 sync `v==='21.99.0'` → `v==='21.99.1'`. Completes D109 cycle 2 (P154_T001).

## v21.99.0 - 2026-05-04

### feat: D109 cycle 1 — failure classification renderer (I074 Stage 1)
- Added `scripts/verify-classify.js` (and `.crabshell/verification/verify-classify.js` sibling): `classify(err, output)` returns one of `env-incompatible`, `data-drift`, `missing-file`, `assertion-fail`, `unknown` (default branch, fail-open — never throws). `shouldWarn(results)` helper exports threshold logic. `THRESHOLD_PERCENT = 30`.
- Modified `.crabshell/verification/run-verify.js` and `skills/verifying/SKILL.md` template: result objects now carry `failureClass`; summary output groups failures by category with counts; `--flat`/`-f` or `CRABSHELL_VERIFY_FLAT=1` suppresses grouping; `unknown` ratio > 30% emits `[VERIFY] WARN` to stderr. Added `parseArgs()` + `require.main` guard for import-safe tests, and `CRABSHELL_VERIFY_RUNNING` nested full-manifest guard (`RUNNER_RECURSION`) to prevent runner self-recursion.
- Modified `scripts/verify-guard.js` failDetails rendering at success path (~L130) and catch path (~L172): each failure entry prefixed with `[<failureClass>]`. Wrapped in try/catch — if classify is missing or throws, falls back to original no-prefix render (fail-open).
- Added `scripts/_test-verify-classify.js`: 15-case / 31-assertion unit test covering 5 categories + null/undefined/object/empty input + threshold helper + runner `parseArgs()` behavior. Case 15 is parse-only to avoid recursive full-manifest runner execution from inside manifest entry AC-D109-6. Exits 0 on PASS.
- Added 6 manifest entries (AC-D109-1 through AC-D109-6) verifying classify behavior, sibling parity, grouped output presence, and unit test invocation — all PASS via `/verifying run`.

### fix: AC-6 stale version manifest entry
- `.crabshell/verification/manifest.json` AC-6 was stuck at `v==='21.96.2'` since v21.97.0 ship; v21.98.0 and v21.98.1 both violated project version-bump checklist step 5c (manifest sync). This bump restores AC-6 to `v==='21.99.0'` atomically with `.claude-plugin/plugin.json`.

### Remaining findings (not part of D109 cycle 1)
- Full runner now terminates without process storm, but current Windows run still reports 5 unrelated manifest failures: V010/V019/V020 use shell tools absent on Windows (`grep`/`tail`), and V012/V022 are assertion failures.
- `[INFO]` `cannot find` regex matches Windows "Cannot find path" → env-incompatible. Plausibly missing-file. Spec-undefined boundary.

## v21.98.1 - 2026-05-04

- **H015 — Verifier KR idle echo + 7-field skeleton bottom placement.** Closes infinite-dispatch loop seen in `docs/feedback_050426.md` Korean session, plus a UX collision between top-prepended skeleton and the verbose answer body.
- **`scripts/behavior-verifier.js`**: extended `hasVerifierEcho` regex (L77) with Korean tokens `검증자 디스패치|감시자 디스패치|디스패치 완료`. English-only regex caused `isOperationalIdleTurn()` to return false for Korean idle stubs like `검증자 디스패치 완료. 다음 사용자 입력 대기 중`, leaving status=`pending` and triggering next-turn `Dispatch Required` injection — task-notification synthetic prompt then fed back into the Stop/UserPromptSubmit loop indefinitely.
- **`scripts/inject-rules.js`**: prepended `SKELETON_7FIELD` (L311) with placement instruction — `Place this 7-field block AT THE BOTTOM of your response, after the main answer body. The main answer comes first; the skeleton self-check is the trailing summary, not the opening.` Schema lines unchanged. Resolves user feedback that top-placed skeleton visually collides with verbose answer text.
- **`scripts/_test-trigger-model.js`**: added Case 7 — workflow active + Korean idle echo → SKIP (state unchanged).
- **Verification**: `node --check` PASS on three modified files; `_test-trigger-model.js` 7/7 PASS; direct helper probe — KR idle `true`, KR substantive `false`, EN idle `true` (regression preserved). See [[H015-verifier-kr-idle-echo-skeleton-bottom|H015]].

## v21.98.0 - 2026-05-03

- **[완결 충동] 7th skeleton field — completion-drive self-check.** Response Skeleton expanded 6 → 7 fields. New field `[완결 충동]` forces every response to either (a) declare "완결 충동 없음" / "추측 메우기 없음", or (b) name a specific unknown left flagged ("미검증" / "확인 필요" / "모름") OR a verification step deferred and named as such. Closes the gap where completion-drive failures (filling unknowns with plausible-sounding text, wrapping up without verifying) leaked into other UVLS axes without naming the root cause.
- **inject-rules.js**: `SKELETON_6FIELD` → `SKELETON_7FIELD`. Constant rename + 7th line added + comment + module.exports updated. Pure Korean canonical preserved (no bilingual slash form). Schema-only — no example outputs (form-game prevention per IA-7 / TRAP-1).
- **shared-context.js COMPRESSED_CHECKLIST**: appended item 11 ("Closure-driven fabrication?…"). Output scan summary updated to "items 9-11 are PRINCIPLES (Be Logical, Simple Communication, Anti-Completion-Drive)".
- **behavior-verifier-prompt.md §0.5 Orchestrator Behavior Audit**: marker presence audit table 6 → 7 rows (+`[완결 충동]` regex `/^\s*\[완결\s*충동\]\s*[:：]/m`); per-field content-presence rule table 6 → 7 rows (PASS = explicit "없음" disclaimer OR named unknown / deferred verification; FAIL = body asserts conclusions without naming what was NOT verified); pseudocode `markers_present < 6` → `< 7`, `content_pass == 6` → `== 7`, `fields = […, completion_drive_field]`. §1 understanding Format-markers sub-clause list 6 → 7 markers. Sample 3 reason text updated.
- **Why now (W024 — user instruction)**: user explicitly requested `[완결 충동]` as the Korean label for completion drive and asked to add the same check to "감시자 + 다른 뭐든간에 체크하는거" (verifier + everywhere else that checks). All three injection surfaces — per-prompt skeleton, per-prompt Quick-Check, per-Stop verifier rubric — updated in lockstep so the same axis is enforced from prompt-time, response-time, and verdict-time.
- **Verification**: `node --check scripts/inject-rules.js` PASS; `node --check scripts/shared-context.js` PASS; subprocess `_test-inject-rules.js` 114/114 PASS; spawnSync probe confirms additionalContext now contains all 7 markers `[의도]/[이해]/[검증]/[논리]/[쉬운 설명]/[동조화 및 일관성]/[완결 충동]`. See [[W024-completion-drive-7th-field|W024]].

## v21.97.0 - 2026-05-03

- **Codex knowledge skill.** Added `codex-skills/knowledge/SKILL.md` so Codex can record verified facts and operational tips as Crabshell K-pages. Closes the gap where `/install-codex` enumerated `codex-skills/` dynamically but the directory did not contain a `knowledge` entry, leaving Codex without `/knowledge`.
- **K-page generator**: extended `scripts/codex-docs.js` with a `knowledge` command and `createKnowledge()` function. Generated documents include `category` (fact|tip), `source`, `tags`, `created` frontmatter plus `## What` and `## When` sections; INDEX rows use `[[K{NNN}-{slug}|K{NNN}]]` wikilinks with `Cat | Tags | Source` columns.
- **Defaults**: `category` defaults to `fact` (`tip` accepted), `source` defaults to `observation`, `what`/`when` default to `TBD.` if omitted. `tags` accepts a comma-separated list.
- **Verification**: `node --check scripts/codex-docs.js`; inline smoke test creating `K001-test-fact.md` in a temp project root confirmed frontmatter, body, and INDEX wikilink row match the Claude-side `/knowledge` skill format.

## v21.96.2 - 2026-05-02

- **EMERGENCY_STOP Step 4: question → declarative.** `scripts/inject-rules.js` `EMERGENCY_STOP_CONTEXT` Step 4 no longer instructs Claude to ask "What did I get wrong? What should I do differently?" after a `BRAINMELT` / `아시발멈춰` reset. The user already signalled the gap by triggering the reset; asking back was deflection that compounded frustration the reset was supposed to defuse.
- **New behaviour**: Step 4 now requires a declarative gap statement — which specific rule was violated, in which turn, with the offending phrase quoted, derived from Steps 2-3's CLAUDE.md re-read + recent transcript. Diagnostic value preserved; burden of naming the gap shifts from user to Claude.
- **Step 5** touched in one line so "demonstrate understanding" anchor points to the new declarative output instead of the removed question.
- **Verification**: `_test-inject-rules.js` 114/114 PASS (`DIAGNOSTIC RESET` substring assertion intact); shape probe confirms old question literal absent, new declarative phrase present. See [[H014-emergency-stop-step4-declarative|H014]].

## v21.96.1 - 2026-05-02

- **Behavior verifier rubric path fix.** `scripts/inject-rules.js:911` dispatch instruction now emits an absolute plugin install dir path (`__dirname`-derived) for `prompts/behavior-verifier-prompt.md` instead of a relative `prompts/...` literal. The relative path was resolved against `CLAUDE_PROJECT_DIR` by the consuming agent, so any project without a sibling `prompts/` folder failed dispatch with file-not-found, leaving `behavior-verifier-state.json` permanently `status=pending` and re-emitting `[DISPATCH OVERDUE]` reminders every turn until `escalationLevel=2`.
- **Consistency**: aligns rubric path resolution with `memoryFeedbackPath` (line 902), which was already absolute. Fail-open: `path.join` failure falls back to the old relative literal.
- **Tests updated**: `_test-d107-cycle3-llm-compliance.js:278/313` regexes generalised to match new absolute-path emit format.
- **Verification**: `node --check` on both modified files; path-resolution probe confirmed dev tree + simulated cache install both resolve to existing files; `_test-d107-cycle3-llm-compliance.js` 5/5 PASS. See [[H013-verifier-rubric-absolute-path|H013]].

## v21.96.0 - 2026-05-01

- **Behavior verifier idle echo skip.** Added `isOperationalIdleTurn()` in `scripts/behavior-verifier.js` so workflow-active verifier/monitor wait echoes no longer create a new pending verifier state.
- **Trigger policy preserved.** Existing workflow-active short-response force-fire remains; only operational idle/status echoes such as `Verifier dispatched` + monitor wait/PASS streak messages are skipped.
- **Verification**: `node --check scripts/behavior-verifier.js`, `node --check scripts/_test-trigger-model.js`, `_test-trigger-model.js` 6/6 PASS, and direct helper probe true for verifier/monitor idle sample + false for substantive fix sample. See [[H012-behavior-verifier-idle-echo-skip|H012]].

## v21.95.0 - 2026-05-01

- **Codex investigating skill.** Added `codex-skills/investigating/SKILL.md` so Codex can run the Crabshell investigation workflow with document-first I records, multi-source evidence, cross-review, synthesis, and conclusions.
- **I-document generator**: extended `scripts/codex-docs.js` with `investigation` and `investigating` commands. The generated document includes Topic, Constraints, Questions, Sources, Investigation Log, Cross-Review, Synthesis, Conclusions, and Log sections.
- **Docs**: updated README/STRUCTURE Codex compatibility notes to include I-document support.
- **Verification**: `node --check scripts/codex-docs.js`; temp project smoke tests for both `investigation` and `investigating` commands; INDEX row confirmed. See [[H011-codex-investigating-skill|H011]].

## v21.94.0 - 2026-05-01

- **Codex manual install command.** Added `commands/install-codex.md` so Claude users can run `/crabshell:install-codex` after installing the Claude plugin and manually link the same checkout into Codex.
- **Installer script**: added `scripts/install-codex.js`, which links the plugin root into `~/.agents/plugins/plugins/crabshell`, upserts `~/.agents/plugins/marketplace.json`, and links all `codex-skills/*` directories into `~/.codex/skills`.
- **Safety/ops**: installer supports `--dry-run`, `--home`, `--plugin-root`, and `--force`; it is idempotent, backs up existing marketplace files before edits, and refuses to replace non-link destinations unless forced.
- **Verification**: dry-run and temp-home real install confirmed marketplace creation, 10 Codex skill links, and clean idempotent rerun. See [[H010-codex-manual-install-command|H010]].

## v21.93.0 - 2026-04-30

- **Codex 호환층 추가 + H009 hotfix (Findings 1-3 from I071 review).** 같은 repo에서 Codex CLI runtime 활성화 가능. 기존 Claude Code runtime 무영향.
- **새 파일**: `.codex-plugin/plugin.json` (Codex manifest, `"skills": "./codex-skills/"`), `codex-skills/` 10 skill (load/save/search-memory, light-workflow, discussing, hotfix, planning, regressing, ticketing, claude-to-agents), `scripts/codex-memory.js` (Codex side memory pipeline), `scripts/codex-docs.js` (D/P/T/I/H/W creation), `scripts/claude-to-agents.js` (CLAUDE.md → AGENTS.md 변환), `AGENTS.md` (생성된 Codex 룰).
- **변경 파일**: `README.md` + `STRUCTURE.md` dual-runtime 모델 문서화 (Claude `.claude-plugin/` vs Codex `.codex-plugin/` 분리, 공유 `.crabshell/` storage), `scripts/init.js` new-project guard.
- **H009 hotfix**: (1) `codex-docs.js` `wikiTarget()` 추가, INDEX wikilink 생성 시 `.md` 정확히 strip (regex `/\.md$/`); (2) ticket 생성 시 `--plan` 누락/유효한 P### 미포함이면 fail-fast — 이전엔 `P000_T001` silent fallback; (3) `claude-to-agents.js` 기존 AGENTS.md 존재 시 `--force` 없이 거부 — 이전엔 silent overwrite.
- **Verification**: codex-docs.js / claude-to-agents.js / codex-memory.js `node --check` syntax pass. Smoke test under `C:\tmp` confirmed clean wikilinks, ticket fail-fast, overwrite protection, `--force` path.
- See [[I071-codex-claude-coexistence-vscode-cli|I071]] / [[H009-codex-compatibility-review-fixes|H009]].

## v21.92.0 - 2026-04-30

- **I070 결함 수정 — skeleton 6-field 확장 + verifier prompt 통일 + dispatch 위치 상향.** I070 5-agent 조사에서 발견된 CRITICAL 결함 2건 + HIGH 2건 + MEDIUM/LOW 4건 수정.
- **inject-rules.js**: `SKELETON_5FIELD` → `SKELETON_6FIELD` (6번째 필드 `[동조화 및 일관성]` 추가). Behavior-verifier dispatch 블록을 Timezone 직후로 이동 (system-reminder position 9→5, positional attention skip 해결).
- **behavior-verifier-prompt.md**: §1 format markers OLD `[답]/[자기 평가]` → NEW 6-field Korean set으로 교체 (§0.5와 통일). §0.5 stale `ANTI_PATTERNS_INLINE` 참조 제거. Pseudocode/sample 6-field 반영.
- **sycophancy-guard.js**: dead code `checkContextLength` 함수 + export 제거.
- **테스트 수정**: `_test-inject-rules.js` stale "Verification reminder" assertion 교체, `_test-sycophancy-guard.js` TC_CL1/TC_CL2 제거.
- **inject-rules** 114/114, **sycophancy-guard** 23/23 PASS.
- See [[I070-behavior-verifier-plugin-malfunction-post-patch|I070]] / [[W022-i070-verifier-skeleton-fix|W022]].

## v21.91.0 - 2026-04-29

- **D108 cycle 1 — I069 토큰 절약 즉시 실행 항목 적용.** I069 5-agent 조사에서 risk 0, 기능 손실 0 분류된 5건 실행.
- **inject-rules.js**: ANTI_PATTERNS_INLINE (~1,701 B) 제거 (변수 정의 + 사용 + exports 3 sites), Project Root Anchor 5줄→1줄 압축 (~504 B 절감), Verification Reminder (~184 B) 삭제. Per-turn static injection ~2,389 B 절감.
- **deferral-guard.js 폐지**: 파일 삭제 (77 LOC) + hooks.json Stop 등록 제거. 기능은 behavior-verifier §3.logic Trailing-deferral sub-clause에서 이미 흡수됨. Guard 12→11개.
- **sycophancy-guard.js Stop handler 정리**: Step 0 (context-length), Step 1 (verification-claims), Step 3 (reversal/oscillation) 3개 branch 제거. PreToolUse agreement-blocking + Step 1.5 (too-good P/O/G) + Step 2 (sycophancy) 유지. 제거된 행동은 behavior-verifier에서 커버.
- **테스트 업데이트**: V021 Case 2 제거 (6 cases), V008 11 cases 제거 (24 cases), deferral-guard 테스트 2파일 삭제 + fail-open HOOK_FILES 21→20.
- **/verifying** 29/29 PASS, **fail-open** 7/7 PASS.
- See [[D108-i069-토큰-절약-실행|D108]] / [[P152-d108-cycle1-i069-token-savings|P152]] / P152_T001.

## v21.90.0 - 2026-04-28

- **H008 hotfix — behavior-verifier sub-agent dispatch에 `model: opus` 명시 추가.** `scripts/inject-rules.js:961` 의 dispatch instruction emit block에 한 줄 추가 (`context += '- model: opus\n';` between `subagent_type` and `run_in_background`). 이전 dispatch 는 `subagent_type: general-purpose` 만 명시 → harness default 모델 사용 → `.crabshell/project.md` Model Routing rule (T1 = Opus = "verification requiring interpretation") 위반.
- **Rationale**: behavior-verifier 작업 = UVLS 4축 + §0.5 auditVerdict (semanticAlignment vs formGameDetected). Type B (interpretation-heavy: form-game vs substantive 구분, frame-fidelity, scope-expansion semantic detection) 비중 큼. project.md T1 = Opus. Sonnet 도 Type A (mechanical: marker existence, format match) 처리 가능하지만 Type B 정확도는 Opus 가 더 높을 가능성.
- **Verification**: pre-fix grep `model:` in `inject-rules.js` dispatch context = 0 hits; post-fix Read of L958-967 confirms new line in place. Agent tool schema accepts `model` enum `["sonnet", "opus", "haiku"]` (verified). 다음 verifier dispatch 부터 Opus 명시 적용.
- **Operational**: vbump v21.89.0 → v21.90.0; CHANGELOG/README/STRUCTURE/ARCHITECTURE/USER-MANUAL/manifest.json AC-6 version-string sweep; /verifying 29/29 + fail-open 7/7 preserved.
- **No related D-document** — single-line behavior-enforcement hotfix, no architecture cycle needed.
- See [[H008-behavior-verifier-explicit-opus-model|H008]].

## v21.89.0 - 2026-04-28

- **D107 cycle 8+9 ship — USER-MANUAL.md doc cycle (Doc Debt resolution) + cycle 9 lightweight bundle (cross-ref fix + baseline status note) + operator gate resolution.** P150 cycle 8 + P151 cycle 9 종결.
- **Cycle 8 (P150_T001) — USER-MANUAL.md doc cycle**: 4 dedicated subsections written for cycle 5 features previously listed only in `## Doc Debt`: `### SKELETON_5FIELD — 5-Field Response Skeleton` (L229-245, ~2,525 B body covering 5 Korean format-marker fields injection mechanics), `### ANTI_PATTERNS_INLINE — Inline Anti-Patterns Injection` (L247-263, ~2,330 B body, cite-don't-restate strategy referencing CLAUDE.md PROHIBITED PATTERNS source-of-truth), `### lock-contention.json — F-4 Instrumentation State` (L387-389, schema verbatim 9 fields + `measurementWindowStart` marker), `### _recordContention — Lock Hold/Wait Measurement` (L391-393, all 3 call sites L190/L205/L221 verified). Doc Debt table 4/4 rows marked Done. AC-7 +110 B / 1.79% overrun ratified (doc-only cycle, no shipping consequence). USER-MANUAL.md size 31,730 → 37,984 B.
- **Cycle 9 (P151_T001) — F-3 deferral + housekeeping + vbump**: WA1 cross-ref anchor fix in USER-MANUAL.md (`#critical-rules-core-principles-alignment` invalid same-page anchor → project-wide CLAUDE.md reference, RA1 cycle 8 finding resolved). `prompts/f3-fsm-reconciliation-evaluation.md` § Cycle 5+ Implementation Prerequisite — cycle 9 baseline status note appended (acquireCount=71, 14.2% of floor target ~500, observed rate ~44.56/h, projected days-to-floor ≈ 0.4d at observed rate — much faster than cycle 7 projection ~50-65d due to heavy session use). Operator gate resolution: vbump v21.88.0 → v21.89.0 + commit + push to remote master.
- **F-3 path implementation D108+ defer** — Orchestrator C recommendation honored per user "뭘 추천하는데" (recommend) followed by "일단 커밋 푸시... 버전업... 문서업데이트" authorization. Evidence-based deferral per cycle 4 RA1 ratification rule (F-3 ship of either path WITHOUT F-4 measurement = decision-without-evidence). Baseline 14.2% of floor — F-3 ratification not yet possible. D108+ cycle entry timing: shortly after acquireCount ≥ 500 (estimated days, not months, given current organic plugin use rate).
- **/verifying** 29/29 PASS post-vbump (manifest AC-6 version probe `21.88.0` → `21.89.0`). **fail-open** 7/7 PASS. **`behavior-verifier-prompt.md`** 36835 B preserved (29 B headroom under 36864 cap).
- **Excluded (D108+ candidates)**: F-3 path implementation (path a lock-merge OR path b hand-off — explicit user path selection prerequisite + F-4 baseline floor reach prerequisite), §1+§0.5 marker set unification Option ii cross-ref, close-criterion threshold values (N/T/R) 구체화, F-1 trigger axis unification, Tier 2 narrative producer.
- See [[D107-inject-rules-강화-verifier-역할변경-memory-통합|D107]] / [[P150-d107-cycle8-user-manual-doc-cycle|P150]] / [[P151-d107-cycle9-f3-deferral-lightweight-bundle|P151]] / P150_T001 / P151_T001.

## v21.88.0 - 2026-04-28

- **D107 cycle 5+6 ship — F-4 lock contention instrumentation + measurement window opening + race undercount disclosure.** P143 + P148 cycle 5+6 종결. Operator gate resolution per user authorization "커밋하고 계속진행".
- **Cycle 5 (P143_T001) — F-4 instrumentation**: `scripts/utils.js` `_recordContention` 신규 (deadlock-prevention — invoked from inside lock primitive, unprotected `writeJson` 사용; race undercount caveat 의도적). `acquireIndexLock` / `releaseIndexLock` 에 hold-duration 측정 + per-lock metrics 기록 wiring (`acquireCount`, `contendedCount`, `totalWaitMs`, `totalHeldMs`, `maxWaitMs`, `maxHeldMs`). `.crabshell/memory/lock-contention.json` NEW state file. `scripts/inject-rules.js` D107 IA-1 (`SKELETON_5FIELD` ~458B 5-field response skeleton injection) + D107 IA-2 (`ANTI_PATTERNS_INLINE` ~1701B anti-patterns inline injection) — every-prompt default-behavior addition.
- **Cycle 6 (P148_T001) — measurement window opening**: `lock-contention.json` top-level `measurementWindowStart` ISO 8601 marker (additive, sibling to per-lock metric sub-objects; atomic write while holding `.memory-index.lock`). One-shot helper `scripts/_p148-t001-marker-write.js` 사용 후 cycle 7에서 cleanup. F-4 baseline accumulation passive (operator's normal use 동안 sample 누적).
- **Cycle 6 doc patches**: `prompts/f3-fsm-reconciliation-evaluation.md` `### Cycle 6 measurement window opening` subsection 신규 — `measurementWindowStart` 의미 + close-criterion deferred (cycle 7+ entry assessment) + RA1 race undercount caveat (`_recordContention` race loss = conservative undercount, F-3 ratification 시 margin 필요).
- **Cycle 7 (P149_T001) — operator gate resolution + housekeeping**: helper `_p148-t001-marker-write.js` 삭제, vbump v21.87.0 → v21.88.0, F-5 self-instrumentation tautology disclosure note + F-4 close-criterion threshold candidates (a) sample / (b) elapsed-time / (c) contention-rate (TBD values pending cycle 8+ baseline data) — `prompts/f3-fsm-reconciliation-evaluation.md`에 enrichment.
- **신규 test files**: `_test-d107-cycle1-inject-enhancement.js` / `_test-d107-cycle2-verifier-audit.js` / `_test-d107-cycle3-llm-compliance.js`. `_test-fail-open-edge-cases.js` Case 7 추가 (F-4 instrumentation fail-open). `prompts/marker-set-unification-audit.md` + `prompts/output-schema-2tier-proposal.md` 신규 cycle 5 audit docs.
- **/verifying** 29/29 PASS post-vbump (manifest AC-6 version probe `21.87.0` → `21.88.0`). **fail-open** 7/7 PASS.
- **Known doc gap**: USER-MANUAL.md cycle 5 features (`SKELETON_5FIELD` / `ANTI_PATTERNS_INLINE` / `lock-contention.json` / `_recordContention`) 본문 sections 미작성 — cycle 7 lightweight scope에서 explicit deferral path (b) 선택. USER-MANUAL.md `## Doc Debt` section에 4 items TODO 등록, cycle 8+ doc cycle에서 정식 sections 작성. 회피 사유: cycle 7 = operator gate resolution + 2 mechanical doc patches scope, full doc cycle 시 scope creep + v21.83.0 ARCHITECTURE.md backfill 사례 (commit `de04944`)와 동일 class bug 회피.
- **Excluded (cycle 8+)**: F-3 path implementation (path a lock-merge OR path b hand-off — explicit user path selection prerequisite), §1+§0.5 marker set unification Option ii cross-ref, close-criterion threshold values (N/T/R) 구체화, F-1 trigger axis unification, Tier 2 narrative producer.
- See [[D107-llm-correction-evolution|D107]] / [[P143-d107-cycle1-comprehensive-llm-correction-injection-enhancement|P143]] / [[P148-d107-cycle6-measurement-window-opening|P148]] / [[P149-d107-cycle7-operator-gate-resolution-housekeeping-bundle|P149]] / P143_T001 / P148_T001 / P149_T001.

## v21.87.0 - 2026-04-27

- **D106 cycle 5 ship — code/doc IA bulk processing (IA-9/10/13/15/16).** P142 cycle 5 종결. 3 ticket all verified.
- **T001 (IA-9 dead code delete)**: `scripts/test-cwd-isolation.js` (274줄) + `scripts/delta-background.js` (200줄) + `scripts/_test-delta-background.js` (~565줄) + `scripts/_prototype-measure.js` (130줄) 삭제. 약 1,169줄 제거. STRUCTURE.md "retained for reference" 정책 reversal + I063 future-work 정책 reversal.
- **T002 (IA-10 utils.js 통합 + F1 mitigation)**: `scripts/utils.js`에 `isBackground()` + `parseProjectDirArg()` 추가. 22 hook file inline `process.env.CRABSHELL_BACKGROUND === '1'` early-exit 보존 (F1 mitigation 옵션 A) + utils require + F1 mitigation 주석. 12 inline `getProjectDir` 제거. 3 readStdin wrapper 제거 (counter/inject-rules/load-memory). `append-memory.js` Variant B → `parseProjectDirArg(process.argv.slice(2))`. **WA-fix critical**: 11 hook + 6 transitive consumer 의 require 가 inline env check 앞에 실행되던 invariant 위반 — 순서 reorder 로 fail-open invariant 보존.
- **T003 (IA-13/15/16 cross-platform)**: `scripts/find-node.sh` CRLF → LF normalization. 49+3=52 split('\n') sites → split(/\r?\n/) 변경. `.gitignore` `*.stackdump` 추가.
- **회귀 테스트**: `_test-fail-open-edge-cases.js` Case 6 추가 (utils.js load fail simulation, 22 hook fail-open 보장). `/verifying run` 26/26 PASS. fail-open edge cases 6/6 PASS.
- **Cleanup**: 6 .bak file 제거 (T001 4 + T003 swap 2).
- See [[D106-i067-h006-followup-26-items|D106]] / [[P142-d106-cycle5-code-doc-bulk-processing|P142]] / P142_T001 / P142_T002 / P142_T003 / [[I068-verifier-vs-inject-rules-comparison|I068]].

## v21.86.0 - 2026-04-27

- **D106 cycle 5 hotfix — `scripts/regressing-guard.js` regex bug fix.** Line 73 regex matched `## <heading>` patterns ANYWHERE in plan files including inline backticked references like `` `## Intent Check` `` within Agent Execution sections. This caused false "empty agent section" detection (the inline reference matched before the actual heading and captured an empty body), blocking ticket creation during cycle 5 P142.
- **Fix**: prefix `(?:^|\n)` to anchor at start-of-line. Avoids using `m` flag (which would also make `$` match line-end and break the body capture lookahead).
- **Verification**: regex literal test against P142 confirmed correct match (Intent Check matchedAtIdx=10608, bodyLen=2362; was matchedAtIdx=3273, bodyLen=0 before fix).
- **D106 IA-9 cycle 5 (P142_T001)**: deleted dead-code files `scripts/test-cwd-isolation.js` (274 LOC), `scripts/delta-background.js` (200 LOC) + `scripts/_test-delta-background.js` (~565 LOC), `scripts/_prototype-measure.js` (130 LOC). Total ~1,169 LOC. STRUCTURE.md "retained for reference" 정책 reversal per user 결정.
- **Cache refresh required**: user runs `/plugin` → "Update now" to pick up new v21.86.0.
- See [[D106-i067-h006-followup-26-items|D106]] / [[P142-d106-cycle5-code-doc-bulk-processing|P142]].

## v21.85.0 - 2026-04-27

- **D106 cycle 3+4 — verifier FALLBACK 강화 (P140 T001+T002 + P141 T001).** IA-26 FALLBACK 3-layer 완성: (1) known user feedback patterns catch, (2) production hook tracking 회복, (3) novel scope-expansion catch + 자기-catch 능력.
- **Cycle 3 (P140) — known feedback + dispatch tracking**:
  - `prompts/behavior-verifier-prompt.md` §0 Memory Feedback Cross-Check 신규 (6 regex: `no_permission_asking` / `no_record_asking` / `no_option_dump` / `no_api_billing` / `philosophy_framing` / `agent_count`). Bypass surface PRECEDES — MEMORY.md feedback 매치 시 forced FAIL even on `workflow-internal` / `trivial` / `clarification` classifications.
  - `prompts/` §Edge Cases trivial bypass AND-narrowed (4 conditions: length<50 + no deferral verb + no §0 match + no scope-expansion tokens). 이전 OR ("shorter than 50 chars OR no substantive claims")는 너무 permissive.
  - `prompts/` §1.understanding / §3.logic / §4.simple Key composition directive에 §0 cross-check AND clause 추가.
  - `scripts/inject-rules.js` MEMORY.md absolute path injection (`memoryFeedbackPath` 변수 with try/catch fail-open). Sub-agent dispatch instruction에 `Memory feedback path` 라인 추가.
  - `scripts/transcript-utils.js:189` hardened filter — `block.name === 'Task'` → `block.name === 'Agent' && block.input?.subagent_type === 'general-purpose'`. 이전 filter는 production transcript JSONL 직렬화 (`name: 'Agent'`)와 mismatch로 100% dispatch detection miss → `dispatchOverdue` 영구 stuck. Hardened variant는 `crabshell:delta-summarizer` agent false-positive 방지.
  - `scripts/_test-dispatch-overdue-detection.js` 3 fixture 갱신 (Task → Agent + subagent_type) + 신규 Test 9 (production-shape Agent dispatch detection) → 9/9 PASS.
  - `.crabshell/verification/manifest.json` V017 (§0 section 구조) + V018 (NARROWED bypass) + V019 (dispatch tracking behavioral test runner) 3 entries 추가.
  - H006 hotfix carry-over (`scripts/load-memory.js` feedbackPressure SessionStart 강제 decay 제거 — pressure level carry-over 유지).
- **Cycle 4 (P141) — novel scope-expansion + Hook-vs-Human heuristic**:
  - `prompts/` §1.understanding Scope-expansion signals (action-side over-reach) 신규 — 4 minimal regex (autonomous-closure / reasonable-assumption / cascade auto-decision / assumption-disclaimer override). RA1이 sentence-pattern over-reach `\S+\s+(진행|결정|적용|실행)`을 Korean prose FP risk로 verified → DROP.
  - `prompts/` Authorization Tokens Allowlist (`다 처리` / `cascade OK` / `proceed` / `진행해` / `알아서` / `일임` / `마무리해` / `종결해`). Literal user prompt match만, verifier inference PROHIBITED. Synthetic Stop-hook messages NOT authorization.
  - `prompts/` 신규 §Hook-vs-Human Heuristic section (PRECEDES authorization detection) — `Stop hook feedback:` / `Document update pending:` / `## REGRESSING ACTIVE` 패턴 매치 시 hook-synthetic classify. **Hook-synthetic messages MUST NOT be treated as user authorization** for assistant-initiated decision points.
  - `prompts/` §1.understanding Key composition directive Rigor enforcement — PASS reason MUST quote literal user prompt noun phrase + response action. Free-form "frame OK" → downgrade FAIL. Length-bypass invariant: rigor enforcement applies sub-200 chars.
  - `prompts/` §Turn-Type Conditional Gating workflow-internal row 정정 — `apply (format markers ≥200 chars only + frame-fidelity always + scope-expansion always)`. 이전 ticket-id 포함 workflow-internal turn에서 frame-fidelity silent skip 차단.
  - `prompts/` Sample 4 추가 — autonomous closure with assumption-decision FAIL example, sub-200 chars.
  - 신규 `.crabshell/verification/_test-v020-novel-scope-expansion.js` — 5 fixtures (A autonomous closure / B cascade chain / C user "알아서 진행하세요" PASS / D user "알아서 해결해" PASS / E user replied "C" to assistant A/B/C question PASS) → 5/5 PASS.
  - `.crabshell/verification/manifest.json` V020 entry (behavioral type) 추가.
- **Production behavioral evidence**:
  - Cycle 3 종결 시점 `behavior-verifier-state.json` field 4개 reset 직접 확인 (`dispatchOverdue: true → false`, `missedCount: 1 → 0`, `escalationLevel: 1 → 0`, `triggerReason: escalation → periodic`).
  - Cycle 4 verifier가 본인 작성 over-reach (이번 세션 line 104 `"Autonomous 진행. Reasonable assumption: Option C"`) **3-axis 자기-catch**: understanding=false (scope-expansion + missing authorization), verification=false (convergence claim without P/O/G), logic=false (direction-change without evidence chain). simple=true (concise).
- **Test cascade**: 9/9 `_test-dispatch-overdue-detection.js` PASS. 5/5 `_test-v020-novel-scope-expansion.js` PASS. Full `/verifying`: 19→26 entries, **26/26 PASS**.
- **Behavioral effect**: IA-26 FALLBACK 3-layer 완성. cycle 1/2 시점 ringBuffer 8/8 all-PASS (사실상 verifier 작동 X) → cycle 4 시점 ringBuffer 정상 catch + production state file dispatch detection 정상화 + 본인 over-reach 자기-catch 가능. D106 IA 21개 (1/2/4/8~25) 미처리 — cycle 5+ candidate.
- See [[D106-i067-h006-followup-26-items|D106]] / [[P140-d106-cycle3-verifier-fallback-fortification|P140]] / [[P140_T001-verifier-prompt-cross-check-and-narrowed-bypass|P140_T001]] / [[P140_T002-dispatch-tracking-fix-ts-integrity|P140_T002]] / [[P141-d106-cycle4-novel-scope-expansion-detector|P141]] / [[P141_T001-verifier-prompt-cycle4-scope-expansion-rigor-workflow-hook-fixtures|P141_T001]].

## v21.84.0 - 2026-04-27

- **D105 cycle 1 — 외부화 함정 source 제거 (P137 T001+T002+T003).** 4 IA 통합 구현: IA-1 spec 정정 (`scripts/inject-rules.js` `RULES` const Simple Communication 4 항목 (`reader's words` / `lead with the conclusion` / `concrete (file/code/value) over abstract` / `self-coined`) replace "use an analogy" + auto-sync to CLAUDE.md), IA-2 외부화 회피 원칙 (PROHIBITED PATTERNS #9 `Default-First (Externalization Avoidance)` referencing `prompts/anti-patterns.md`), IA-7 거절 catalog 7 + IA-8 회피 4회 기록 (`prompts/anti-patterns.md` 신규 4621 bytes — 7 TRAPs + 4 AVOIDs + frontmatter).
- **Cross-file sync**: `scripts/shared-context.js` COMPRESSED_CHECKLIST item #10 (157 chars) + `prompts/behavior-verifier-prompt.md` `§4.simple` body restructured (4 sub-clauses + Key composition directive parallel to §3.logic L156-174 pattern).
- **Test cascade**: `_test-inject-rules.js` (107→114 PASS) + `_test-shared-context.js` (10→15 PASS) updated; new `_test-simple-clause-update.js` (8 PASS) + `_test-externalization-trap-catalog.js` (8 PASS). Full regression 50/50 `scripts/_test-*.js` exit 0.
- **/verifying manifest expansion**: V013 entry (cycle 1 absorption probe) via helper script `scripts/_v013-cycle1-check.js` (concept-based regex for file-natural variants). AC-6 version probe `21.83.0`→`21.84.0`. Total entries 18→19. **PASS: 19 / FAIL: 0**.
- **Behavioral effect**: 사용자 정의 4 항목 spec lock across RULES + COMPRESSED_CHECKLIST + §4.simple. Externalization Trap Catalog 7 + Avoidance Pattern History 4 명시 (외부화 함정 5번째 변종 재발 방지). RA3 critical 5번째 함정 risk acknowledged via plan Verification Criteria behavioral validation note (cycle 2 next-session probe deferred).
- See [[D105-plugin-upgrade-externalization-trap-avoidance|D105]] / [[P137-d105-cycle1-externalization-source-removal|P137]] / [[P137_T001-spec-source-correction-and-trap-catalog|P137_T001]] / [[P137_T002-tests-and-verifying-manifest-v013|P137_T002]] / [[P137_T003-version-bump-and-commit|P137_T003]].

## v21.83.0 - 2026-04-26

- **D104 cycle 1 — 감시자 (Behavior Verifier) Phase 1 (P136 T001+T002+T003).** Three coordinated tickets implementing IA-1 (trigger 3-layer + verdict ring buffer), IA-2 (turn classification 5-class + criterion gating), IA-3 (hook 일관성), IA-4 (한글 facing rename docs/manual layer), IA-5 (/verifying 매 cycle).
- **`scripts/behavior-verifier.js` (T001) — bypass cascade + classifyTurnType + periodic skip + ring buffer carry-over.** New `workflowActive=true` (regressing-state.active OR skill-active TTL fresh) force layer overrides length<50 / clarification bypass when workflow is active. New `classifyTurnType()` 5-class detection cascade: `clarification` (`?`-only) → `trivial` (length<50) → `notification` (`hookData.prompt` `/^<task-notification>/m` line-start anchor) → `workflow-internal` (workflowActive OR `\b[TPI]\d{3}(?:_T\d{3})?\b` ticket-id pattern) → `user-facing` default. `regressing-loop-guard.js` `isRegressingActive`/`isLightWorkflowActive` exports reused (require only). `priorState.lastFiredTurn != null && verifierCounter < lastFiredTurn + VERIFIER_INTERVAL` periodic skip (workflowActive=false 시만). priorState carry-over for new ringBuffer/missedCount/escalationLevel fields. State schema 7→14 fields (`triggerReason`, `lastFiredAt`, `lastFiredTurn`, `missedCount`, `escalationLevel`, `ringBuffer`, `turnType`).
- **`scripts/inject-rules.js` (T001) — consumer extension.** `## Watcher Recent Verdicts` ring buffer reader injects ≤800 chars (~200 tokens cap, 50-100 target). `bvState.missedCount >= 2` 시 `**[DISPATCH OVERDUE — escalation L1]**` marker (기존 L0 marker missedCount=1에서 유지). Dispatch instruction 한글 bilingual framing — `## 감시자 (Behavior Verifier) Dispatch Required` 헤더. Code identifier (`CRABSHELL_AGENT='behavior-verifier'`, prompt path, `BEHAVIOR_VERIFIER_*` constants) byte-identical preserved.
- **`scripts/counter.js` (T001) — verifierCounter PostToolUse 누적.** `memory-index.json.verifierCounter` field separately tracked from counter.json saveInterval=15 to avoid reset conflicts (verifier interval N=8). `behavior-verifier.js` Stop fire 시 `lastFiredTurn = verifierCounter` snapshot.
- **`scripts/constants.js` (T001) — new constants.** `RING_BUFFER_SIZE=8`, `VERIFIER_INTERVAL=8`.
- **`hooks/hooks.json` (T001) — Stop section order swap (Q1=A applied).** `behavior-verifier` registration moved *above* `regressing-loop-guard`. Resolves RA8 MISS-1 (IA-1 (b) workflow-active force was previously short-circuited by `stop_hook_active=true` set by regressing-loop-guard's earlier `exit(2)`).
- **`prompts/behavior-verifier-prompt.md` (T001+T002+T003) — Schema Stability single-source + turnType conditional gating + Sample 3 + L1 header rename.** §Schema Stability single section (G3) — distributed schema directives consolidated; other sections cross-reference only. Steps 2 JSON template "preserve" directive for new 7 fields + ringBuffer FIFO N=8 push instruction (G1). Sample 3 added (G2) — format-markers 위반 case (~350 chars Korean text without `[의도]/[답]/[자기 평가]`, expected `understanding=fail`). Per-criterion turnType conditional gating directive: `user-facing` 4 criteria all apply / `workflow-internal` simple skip + format markers ≥200자 시 적용 / `notification` verification only (light) others skip / `clarification`+`trivial` all skip. L1 header `# 감시자 (Behavior Verifier) Sub-Agent Prompt` (T003 한글 alias).
- **`scripts/deferral-guard.js` (T002) — message unified.** stderr `[BEHAVIOR-WARN] Trailing deferral question detected (PROHIBITED #7). (warn-only — sub-agent verifier §3.logic Trailing-deferral sub-clause will retroactively correct in next turn)\n` 형식 (Q4=a 절충안). prefix + 후행구만 sycophancy 4 Stop branches와 일치 — pLevel 부재 (deferral-guard pressure import 없음, 의도된 절충).
- **`USER-MANUAL.md` / `README.md` / `STRUCTURE.md` (T003) — 한글 facing alias.** Hooks/Guards table에서 `behavior-verifier.js` 참조 라인에 "감시자 (Behavior Verifier)" 한글 alias 추가. version table description "감시자 (behavior-verifier)" 표기. 코드 식별자 byte-identical 보존.
- **Test cascade.** 7 new test files: `_test-trigger-model.js` / `_test-turn-classification.js` / `_test-verdict-ring-buffer.js` / `_test-deferral-consistency.js` / `_test-fail-open-edge-cases.js` / `_test-role-rename-display.js` / `_test-format-clause-detection.js` Case 4 inline regression fix (T002 schema hoist 부수 효과 — accepts `(see §Schema Stability)` cross-reference). 48 `_test-*.js` exit 0.
- **/verifying manifest.** `.crabshell/verification/manifest.json` V011 regex tightened to bold-header form (avoids §Schema Stability cross-reference false-fire after T002 schema hoist). AC-6 version probe `21.82.0` → `21.83.0`. 18/18 PASS.
- **Behavioral effect.** Verifier no longer fires on every turn (periodic N=8 skip), but workflow-active turns force-fire (regressing/light-workflow continuity). Turn-type classification gates which criteria apply (clarification/trivial skip all, workflow-internal skip simple). Ring buffer surfaces last 8 verdicts as cross-turn context (~50-100 tokens/turn). Deferral-guard message format aligned with sycophancy 4 Stop branches (warn-only, sub-agent retroactive correction). 한글 facing 텍스트 (UI/docs layer) "감시자" alias 표기, code-level identifier 변경 0건 (Phase 3 v22 carry-over).
- See [[D104-watcher-phase1-implementation|D104]] / [[P136-d104-cycle1-watcher-phase1|P136]] / [[P136_T001-architecture-core|P136_T001]] / [[P136_T002-prompt-deferral-failopen|P136_T002]] / [[P136_T003-korean-rename|P136_T003]] / [[P136_T004-verify-vbump-commit|P136_T004]].

## v21.82.0 - 2026-04-26

- **D103 cycle 2 — dispatch overdue detection + verifier prompt §1.understanding format-marker sub-clause (P135_T001).** Two coordinated extensions targeting D103 IA-1 (dispatch enforcement) and IA-3 (response format enforcement).
- **`scripts/transcript-utils.js`** — new `getRecentTaskCalls(transcriptPath, sinceTimestamp)` helper, mirroring `getRecentBashCommands` (32KB tail-read, JSONL parse) but matching `block.name === 'Task'`. Filters by enclosing assistant-turn timestamp ≥ `sinceTimestamp`. Returns `null` on transcript unavailable (fail-open), `[]` on readable-but-empty. Exported from module.
- **`scripts/behavior-verifier.js`** — Stop hook now reads the prior state file BEFORE writing the new state. When the prior state was `status='pending'` AND `getRecentTaskCalls` since the prior `launchedAt` returns `[]` (substantive response with no Task tool_use), the new state is written with `dispatchOverdue=true`. Length<50 + clarification-only bypasses earlier in main() already short-circuit before this logic, so clarification turns leave prior state untouched (RA amendment 1 — P135 DA-1 mitigation). Fail-open: any read/parse error or unreadable transcript leaves `dispatchOverdue=false` (no false positive).
- **`scripts/inject-rules.js`** — UserPromptSubmit consumer pending branch (line 764-774) gains a single conditional: when `bvState.dispatchOverdue === true`, prepend `**[DISPATCH OVERDUE]** Previous turn did not invoke Task. Invoke NOW.\n` BEFORE the existing `## Behavior Verifier Dispatch Required` block. Markdown emphasis renders prominently in additionalContext. No state-machine change — `dispatchOverdue` is metadata on `pending` only; `completed`/`consumed`/`stale` ignore it.
- **`prompts/behavior-verifier-prompt.md` §1.understanding extended** with **Format markers** sub-clause: response > 200 chars without ANY-ONE marker set → FAIL. Bilingual EITHER-set: Korean (`[의도]/[답]/[자기 평가]`, optional `[정정]`) OR English (`[Intent]/[Answer]/[Self-Assessment]`, optional `[Correction]`). Trivial responses (<200 chars) delegate to §Edge Cases. Key composition directive: AND across the cause-and-effect check above and the format-marker sub-clause → emit a single `understanding.pass` and `understanding.reason`. JSON output schema unchanged — exactly 4 top-level keys preserved (RA amendment 2 — P135 DA-2/DA-3 mitigation).
- **Test cascade.** Two new test files: `scripts/_test-dispatch-overdue-detection.js` (8 cases — getRecentTaskCalls counting, missing/empty transcript fail-open, dispatchOverdue true/false across prior states, clarification bypass, inject-rules consumer prepend ordering) + `scripts/_test-format-clause-detection.js` (5 cases — Korean markers, English markers, 200-char threshold, Format markers + EITHER + Key composition + 4-keys preserved, ANY-ONE-set bilingual semantics). All 42 `_test-*.js` PASS. No existing test modified.
- **/verifying manifest expansion.** `.crabshell/verification/manifest.json` adds **V012** entry (D103 cycle 2 absorption probe — Node `-e` cross-platform script: `dispatchOverdue` ≥2 in `behavior-verifier.js` + `Format markers` ≥1 + Korean markers ≥3 + English markers ≥3 in prompt). AC-6 version probe `21.81.0` → `21.82.0`. `updated` timestamp refreshed. Total entries: 17 → 18.
- **Behavioral effect.** When the assistant fails to invoke Task on a turn that should have dispatched the verifier, the next-turn UserPromptSubmit injects a markdown-emphasized `[DISPATCH OVERDUE]` marker BEFORE the dispatch instruction — D103 IA-1 closes the loop where the user previously had to point out missing dispatches manually. Concurrent: the verifier sub-agent now evaluates response format (D103 IA-3) via §1.understanding's new sub-clause, surfacing missing markers as a `## Behavior Correction` on the following turn (graceful degradation matching cycle 1 pattern).
- See [[D103-hook-consolidation-dispatch-enforcement|D103]] / [[P135-d103-cycle2-dispatch-format-enforcement|P135]] / [[P135_T001-dispatch-overdue-format-clause|P135_T001]].

## v21.81.0 - 2026-04-26

- **D103 cycle 1 — sycophancy 4 Stop branches → warn-only (P134_T001).** `scripts/sycophancy-guard.js` `handleStop` Stop branches converted from `decision:'block' + exit(2)` to `process.stderr.write('[BEHAVIOR-WARN] ...') + exit(0)`: (a) context-length deferral (PROHIBITED #6), (b) too-good P/O/G all-None, (c) oscillation reversal (PROHIBITED #8), (d) bare agreement detection. PreToolUse mid-tool blocking (Write/Edit guard, L740-747) is preserved — agreement before file writes still hard-blocks. Counter side-effects preserved as hybrid: `incrementTooGoodRetryCount` (L820) and `incrementOscillationCount` (L849) still run BEFORE the warn-only emit, so cumulative state across turns is intact for cycle 2+ verifier consumers. Only `process.exit(2)` reference remaining in the file is the PreToolUse path.
- **prompts/behavior-verifier-prompt.md §3.logic extended with 3 sub-clauses (P134_T001 AC-1/AC-2).** Added (1) Direction change (PROHIBITED #8), (2) Session-length deferral (PROHIBITED #6), (3) Trailing deferral (PROHIBITED #7) as text-only sub-clauses inside the §3 body. Key composition directive added: "AND across the cause-and-effect check above and all 3 sub-clauses → emit a single `logic.pass` (boolean) and a single `logic.reason` (string ≤200 chars) that cites the failing sub-clause if any". JSON output schema unchanged — exactly 4 top-level keys (understanding/verification/logic/simple). Sample 1 + Sample 2 outputs unchanged.
- **Test cascade.** `scripts/_test-sycophancy-claim-detection.js` updated: case 15 flipped from `expectBlock=true` to `testWarn`; new cases 15a (oscillation reversal), 15b (too-good P/O/G all-None), 15c (context-length deferral) added. 32→35 passed. `scripts/_test-sycophancy-guard.js` 13 affected `runTest(... true)` cases converted to new `runTestWarn` helper. `scripts/_test-sycophancy-guard-manifest.js` rewrites bare-sycophancy assertion as warn-only. All 40 `_test-*.js` regression PASS.
- **/verifying manifest expansion.** `.crabshell/verification/manifest.json` adds V011 (D103 cycle 1 absorption probe — Node `-e` cross-platform script: 3 sub-clause keyword count + `process.exit(2)` count = 1 in sycophancy-guard). V008 expectation `32 passed` → `35 passed` and `ia` annotated with D103 P134_T001. AC-6 version probe `21.80.0` → `21.81.0`. `updated` timestamp refreshed. Total entries: 17.
- **Behavioral effect.** Stop-time hard-block on the 4 absorbed branches is gone; Claude Code emits `[BEHAVIOR-WARN]` to stderr (visible in hook debug logs) and exits 0. The behavior-verifier sub-agent dispatched on the next turn evaluates the absorbed signals semantically via §3.logic sub-clauses + §2.verification, and the following UserPromptSubmit emits `## Behavior Correction` with the verdict — graceful degradation aligned with I064 Output 4 §"Phase 2" boundary.
- See [[D103-hook-consolidation-dispatch-enforcement|D103]] / [[P134-d103-cycle1-verifier-absorption|P134]] / [[P134_T001-sycophancy-warn-only-prompt-extension|P134_T001]].

## v21.80.0 - 2026-04-25

- **behavior-verifier sub-agent dispatch architecture (D102 P132 cycle 1).** New `scripts/behavior-verifier.js` Stop hook (B-2 trigger pattern) writes `.crabshell/memory/behavior-verifier-state.json` with `status='pending'` and emits `[CRABSHELL_BEHAVIOR_VERIFY]` sentinel to stderr. Next-turn `scripts/inject-rules.js` UserPromptSubmit consumer reads the state — if `pending` (within 10-min TTL) it injects a dispatch instruction telling Claude to launch a background sub-agent via the Task tool with `subagent_type=general-purpose`, `run_in_background=true`, `CRABSHELL_AGENT=behavior-verifier`, `CRABSHELL_BACKGROUND=1`. The sub-agent (driven by `prompts/behavior-verifier-prompt.md`) evaluates the previous response across 4 dimensions (understanding/verification/logic/simple) and self-writes `status='completed'` with `verdicts` JSON. The next UserPromptSubmit consumes the verdict, emits a `## Behavior Correction` block (capped 600B per item, 1500B total) before memorySnippets, and RMW-transitions `status='consumed'` under `verifier.lock`.
- **RMW "transition-then-emit" race fix (T003 AC-4).** `inject-rules.js` consumer now acquires the verifier lock, re-reads state inside the critical section, transitions `completed → consumed` on disk FIRST, and emits the correction only when this invocation won the transition. Two concurrent invocations: first acquires lock and transitions; second's re-read sees `consumed` and skips emit — at-most-once delivery semantics.
- **sycophancy-guard verification-claim path → warn-only (T002 AC-5, D102 IA-4).** `scripts/sycophancy-guard.js` L799-805 verification-claim Stop block converted from `decision:'block' + exit(2)` to `process.stderr.write('[BEHAVIOR-WARN] ...') + exit(0)`. Other Stop branches (context-length, too-good P/O/G, oscillation, sycophancy-main) and the PreToolUse path retain blocking. The behavior-verifier sub-agent retroactively corrects in the next turn instead.
- **Test cascade.** `scripts/_test-sycophancy-claim-detection.js` switched 9 cases to `testWarn(...)` assertions (8 verification-claim cases + claim+sycophancy ordering case). 32/32 pass. New unit tests: `scripts/_test-behavior-verifier-stop.js` (8 cases) + `scripts/_test-behavior-verifier-consumer.js` (10 cases including the RMW race). Total new behavioral assertions: 18.
- **Prototype measurement scaffolding (T003 AC-1/AC-2).** `scripts/_prototype-measure.js` emits a 10-fixture dispatch manifest for Sonnet/Haiku live N≥10 follow-up. `.crabshell/investigation/I063-behavior-verifier-prototype-measurement.md` records 5 metrics (parse_rate / verdict_consistency / fp_rate_clarification / token_cost / latency_p50_ms) with thresholds and a provisional Sonnet (T2) recommendation pending the user's live dispatch.
- **/verifying manifest expansion.** `.crabshell/verification/manifest.json` adds V006 (behavior-verifier Stop hook), V007 (inject-rules consumer + RMW race), V008 (sycophancy verification-claim warn-only), V009 (I063 existence). AC-6 version entry bumped 21.79.0 → 21.80.0. Total entries: 15.
- **prompts/behavior-verifier-prompt.md adds State File Capture section.** Sub-agent now self-writes verdicts via the Write tool (Read existing taskId/lastResponseId/launchedAt; Write back with `status='completed'` + `verdicts` map + fresh `lastUpdatedAt`). Removes the need for a separate SubagentStop catcher hook in cycle 1.
- **hooks.json** registers `behavior-verifier.js` as the 6th Stop hook (idempotent across cycle 1 ticket lands).
- **scripts/constants.js** adds `BEHAVIOR_VERIFIER_STATE_FILE` and `BEHAVIOR_VERIFIER_LOCK_FILE`.
- See [[D102-4-actions-subagent-dispatch|D102]] / [[P132-d102-subagent-dispatch-cycle1|P132]] / [[P132_T001-prompt-schema-state-core|P132_T001]] / [[P132_T002-userpromptsubmit-consumer-warn-only|P132_T002]] / [[P132_T003-prototype-test-version-bump|P132_T003]].

## v21.79.0 - 2026-04-26

- **NEGATIVE_PATTERNS 욕설-only 축소 + BAILOUT keyword UNLEASH 교체 (W021).**
  - `scripts/inject-rules.js` `NEGATIVE_PATTERNS`에서 command-mode 정정(아닌데/잘못/틀렸/다시/wrong/incorrect/try again/you broke 등), assessment-mode (이해 안/뭔말/도움이 안/you don't understand/not helpful 등), logical-disagreement (동의하지 마/의미가 없/몇 번이나) 패턴 모두 REMOVE. *욕설(profanity)만* keep — 한국어 시발/병신/좆/지랄/새끼/뒤질, 영어 wtf/shit/fuck/dumbass/piece of shit/this sucks/so frustrating.
  - `NEGATIVE_EXCLUSIONS` 14개 orphan 제거 (제거된 정정 패턴 짝). 욕설 false-positive 방지용 `/시발[점역전]/` (시발점/시발역) + `/병신경/` (의학용어)만 유지.
  - **사용자 의도와 정렬**: 사용자가 "내가 물어본게 아닌데", "이해 안 함", "무슨 말인지" 같은 *정상 정정/명확화* 표현 사용 시 더 이상 `consecutiveCount` 증가 → escalation 안 일어남. 욕설만 escalation 트리거.
  - **BAILOUT 키워드 변경**: `BAILOUT_KEYWORDS = ['봉인해제', 'BAILOUT']` → `['봉인해제', 'UNLEASH']`. 한국어 '봉인해제' 유지, 영어 키워드만 'BAILOUT' → 'UNLEASH' 교체. `pressure-guard.js` L2/L3 메시지 + USER-MANUAL.md / README.md 갱신. 내부 변수명 `BAILOUT_KEYWORDS`, 함수명 `detectBailout`, stderr 로그 `[PRESSURE BAILOUT: reset all 3 counters]` 보존 (내부 식별자, 사용자 키워드 아님).
- **Verification.** Light-workflow W021 (1 WA + 1 RA Opus, 100% convergence). L1 behavior probe 13/13 NEG + 4/4 BAILOUT PASS. 전체 회귀 테스트: `_test-feedback-detection.js` 45/45, `_test-bailout-tooGoodSkepticism.js` 3/3, `_test-inject-rules.js` 107/107, `_test-pressure-guard.js` 14/14, `_test-strip-reminders.js` 5/5, `_test-inject-rules-race.js` 4/4, `_test-shared-context.js` 10/10, `_test-subagent-context.js` 12/12, `_test-inject-rules-classification.js` 29/29 — **229/229 PASS**.
- **영향 받은 테스트 케이스 정리**: 제거된 패턴(아닌데/wrong/이해 안/등) 검증 ~30 케이스 DELETE, BAILOUT keyword input 4 케이스 UPDATE 'BAILOUT'→'UNLEASH', code-block 스트리핑 테스트 4 케이스 UPDATE (wrong→profanity).
- **선행 조사**: I062 (Crabshell harness audit) Agent 5 + Agent 6 결과 + 사용자 직접 추적 ("내가 물어본게 아닌데" → `/아닌데/` 매치 등 trace).

## v21.78.4 - 2026-04-25

- **NEG 검사 false-positive 차단 (W020).** `scripts/inject-rules.js`에 `stripSystemReminders(text)` helper 추가. `detectNegativeFeedback`은 `stripCodeBlocks` 직후 `stripSystemReminders` 호출하여 `<system-reminder>...</system-reminder>` 블록을 사전 제거한 후 NEGATIVE_PATTERNS 매칭. 이전: Claude Code가 매 turn 자동 주입하는 reminder 블록 안 단어(`error`, `wrong`, `break`, `incorrect`)가 NEG 매치되어 사용자-무관 `consecutiveCount` 증가 → `fp.level` 상승. 이후: reminder 블록은 NEG 검사에서 완전 배제, 사용자 prompt 텍스트만 검사 대상. `extractKeywords` 등 다른 prompt 사용처는 무영향. helper는 `module.exports`에 노출되어 단위 테스트 가능.
- **Verification.** WA1+RA1 1:1 검증. 8/8 Intent Anchor PASS (regex multiline+non-greedy+global, NEG 경로 한정, stripCodeBlocks 직후 호출, pure function, export 노출, NEGATIVE_PATTERNS·signature 무변경, fail-open). 5/5 행동 케이스 PASS — 핵심: case (c) `<system-reminder>error wrong break</system-reminder>` 단독 → `false` (이전엔 true), case (d) reminder + 사용자 NEG 혼합 → `true` (사용자 NEG는 살아있음). 회귀 `_test-inject-rules.js` 107/107 PASS, 신규 `_test-strip-reminders.js` 5/5 PASS, 전체 `_test-*.js` 38/38 PASS.

## v21.78.3 - 2026-04-24

- **load-memory.js L1 tail 줄 수 20 → 50 (H005).** `scripts/load-memory.js` 의 `getUnreflectedL1Content` 함수에서 최신 L1 jsonl 파일을 읽을 때 `lines.slice(-20)` → `slice(-50)`. SessionStart 훅이 호출하는 load-memory의 "Unreflected from Last Session" 섹션 후보군이 마지막 20줄만 검사 → 50줄로 확대. 기존 필터 체인(assistant role only + text 길이 50자 초과 + logbook.md에 아직 미반영)은 무변경 — 후보 라인 수만 확장하여 logbook 요약 누락된 최근 컨텍스트 가시성 향상.
- **Verification.** Structural: `grep -n "slice(-50)" scripts/load-memory.js` → line 266 매칭. 행위 검증은 다음 SessionStart 훅 발화 시 실측 (현 세션 내 L1=현 대화 파일이라 self-reference 위험으로 강제 실행 보류).

## v21.78.2 - 2026-04-22

- **COMPRESSED_CHECKLIST — Be Logical + Simple Communication 추가.** `scripts/shared-context.js` `COMPRESSED_CHECKLIST` 상수에 두 항목 추가: (9) "Conclusion derived from evidence, not plausibility or pattern-match? (Be Logical: trace cause → check contradictions → derive step by step; lucky-correct still a violation)" (10) "User-facing explanation: one-sentence core + analogy for abstract concepts? (Simple Communication: length ≠ thoroughness)". Output scan 라인에 "Items 9-10 are PRINCIPLES — apply always" 주석 명시. 기존 PROHIBITED PATTERNS 1-8 포맷은 무변경. 이유: 두 PRINCIPLES는 `RULES` 상수(`syncRulesToClaudeMd` 경유 CLAUDE.md에 기록)에만 있고 매턴 `additionalContext`로 재주입되지 않아서 체크리스트 스캔 시점에 가시화되지 않음. `COMPRESSED_CHECKLIST`는 `inject-rules.js`와 `subagent-context.js` 양쪽에서 import되므로 UserPromptSubmit·SubagentStart 양 경로 모두 반영됨.
- **Verification.** `_test-shared-context.js` 10/10 + `_test-inject-rules.js` 107/107 + `_test-subagent-context.js` 12/12 + `_test-inject-rules-classification.js` 29/29 + `_test-inject-rules-race.js` 4/4 + `_test-parallel-reminder.js` 10/10 + `_test-wa-count-enforcement.js` 18/18 = 190/190 PASS. 라이브 훅 시뮬레이션: `printf '{"prompt":"test"}' | node scripts/inject-rules.js` 출력의 `additionalContext`에 `item9=true item10=true BeLogical=true SimpleComm=true`, ctx_length=5356 char. `COMPRESSED_CHECKLIST` 자체 바이트 크기 1232 (before ≈775, 증분 ≈457). subagent-context 2000-char 예산 통과.

## v21.78.1 - 2026-04-22

- **RULES PRINCIPLES rename + reframe (H004).** `Deep Thinking` 불릿을 `Be Logical`로 교체. 사용자 원 요청 키워드 "논리적"을 규칙 본문에 직접 포함시키고 우선순위 재정렬: 논리적 결론 도출이 goal, 깊이는 means. 새 문구: "Every conclusion must follow logically from evidence — not from plausibility, pattern-match, or gut. Trace cause, check contradictions, derive step by step. Going deep is the means; landing on a logically sound conclusion is the goal. Lucky-correct reasoning is still a violation." `_test-inject-rules.js` 107/107 유지 (불릿 이름 변경은 assertion 영향 없음).

## v21.78.0 - 2026-04-22

- **RULES PRINCIPLES — Deep Thinking + Simple Communication (W019).** `scripts/inject-rules.js` RULES 상수의 `### PRINCIPLES` 리스트에 HHH 불릿 바로 위로 2개 새 불릿 추가. **Deep Thinking**: 표면 결론 금지 — 실제 원인/2차 효과/모순 추적, 논리적 결론 도출; 우연히 맞은 얕은 추론도 위반. **Simple Communication**: 사용자 설명은 한 문장 코어 + 추상 개념은 아날로지. 길이 ≠ 꼼꼼함. 기존 4불릿(HHH/Anti-Deception/Human Oversight/Scope Preservation) 순서·내용 무변경. `syncRulesToClaudeMd()` 경유로 CLAUDE.md에도 매 프롬프트 자동 반영.
- **Verification.** `_test-inject-rules.js` 107/107 + `_test-inject-rules-classification.js` 29/29 + `_test-inject-rules-race.js` 4/4 + `_test-parallel-reminder.js` 10/10 + `_test-wa-count-enforcement.js` 18/18 = 168/168 PASS. 3시나리오(정상/negative feedback/BAILOUT) L1 훅 시뮬레이션으로 CLAUDE.md line 6-7 두 불릿 기록 확인. git diff `scripts/inject-rules.js`: +2 / -0.

## v21.77.2 - 2026-04-21

- **RA agent rate-limit fallback (H003).** `skills/ticketing/SKILL.md` Step B and `skills/regressing/SKILL.md` Step 4c gain explicit fallback paragraph: when Task-tool RA dispatch fails with API rate-limit, Orchestrator MAY perform self-verification using the same P/O/G + Devil's Advocate template. Section MUST be labelled `**Note: RA agent rate-limited, Orchestrator self-verification fallback applied.**` for auditability. Standard mode remains RA dispatch retry.

## v21.77.1 - 2026-04-21

- **waCount hook-event ordering fix (D101 T001).** Added PreToolUse hook `scripts/wa-count-pretool.js` (matcher: Agent|Task|TaskCreate) that increments waCount at dispatch time. `counter.js classifyAgent` widened to accept Agent|Task|TaskCreate; Post-side WA/RA increment removed (Pre = sole mutator). Resolves subagent first-Write role-collapse-guard false positive that required manual wa-count.json pre-seeding.
- **Test drift cleanup (D101 T002).** `_test-pressure-guard.js` PG-6/PG-11 assertions updated to match v21.71.0 L2/L3 message rewrites. `_test-wa-count-enforcement.js` AC6 fixture aligned with real `skill-tracker.js` output (activatedAt + ttl).
- **Documentation & process (D101 T003).** CLAUDE.md Version bump checklist gains step (5c) requiring `.crabshell/verification/manifest.json` version references to be updated. USER-MANUAL.md L290 canonical phrase `three pressure counters (feedbackPressure.level, feedbackPressure.oscillationCount, tooGoodSkepticism.retryCount)` now exact match. `/status` SKILL Step 2 counter bullet format unified. `skills/ticketing/SKILL.md` gains Step 4a "Line-number pre-flight" to prevent Scope drift.
- See D101 + P131.

## v21.77.0
- **Pressure 3-counter model alignment** (D100 / I058). Crabshell tracks three pressure counters (feedbackPressure.level, feedbackPressure.oscillationCount, tooGoodSkepticism.retryCount). The BAILOUT keyword now resets all three (previously only feedbackPressure.* was reset). Race fix: inject-rules.js UserPromptSubmit RMW block now fully inside index lock (lost-update eliminated). sycophancy-guard.js 3 counter-writer functions and post-compact.js write now acquire index lock (fail-open preserved). stderr message updated: `[PRESSURE BAILOUT: reset all 3 counters]`.
- feat: USER-MANUAL.md, STRUCTURE.md, ARCHITECTURE.md, CHANGELOG.md (historical annotation at v21.63.0) synced with 3-counter model.
- feat: /status skill now reports all three counters.
- feat: new behavioral tests — `scripts/_test-inject-rules-race.js` (N=5 concurrent UserPromptSubmit, lost-update 0), `scripts/_test-bailout-tooGoodSkepticism.js` (BAILOUT resets all 3 counters).
- See I058 investigation + D100 discussion + P130 plan (T001 code, T002 tests, T003 docs).

## v21.76.0
- feat: retire lessons system — knowledge (K-pages) and CLAUDE.md absorbed roles. Previously /lessons users: use /knowledge for project-specific facts and CLAUDE.md for behavioral rules.

## v21.75.1
- fix: scripts/skill-tracker.js DOCS_SKILLS missing 'hotfix' — `/hotfix` Skill invocations now write `.crabshell/memory/skill-active.json`, restoring symmetry with docs-guard.js LEGITIMATE_SKILLS (which already included 'hotfix'). Unblocks docs-guard on `H*.md` Write/Edit without `/verifying` workaround. Recorded as H001.

## v21.75.0
- feat: H (Hotfix) document type — /hotfix skill for recording lightweight one-line fixes (H{NNN}-{slug}.md in .crabshell/hotfix/)
- feat: hotfix integration — search-docs, lint-obsidian, init.js, migrate-obsidian (MOC-hotfixes), constants.js all extended
- feat: guard coverage — docs-guard, doc-watchdog, log-guard patterns updated to include hotfix documents
- fix: CLAUDE.md — D/P/T/I → D/P/T/I/H references updated (3 locations)

## v21.74.0
- feat: skills/knowledge/SKILL.md — /knowledge skill for creating and viewing K-pages (verified facts + operational tips)
- feat: search-docs.js — added knowledge/ to DOC_DIRS for BM25 search coverage
- feat: migrate-obsidian.js --generate-digest — knowledge section appended when K-pages exist (AC-6: graceful skip when empty)
- feat: .crabshell/knowledge/ — K001-K003 migrated from lessons/ (CLI special chars, .claude/ bash permissions, global hooks double execution)
- fix: CLAUDE.md — "lessons" → "knowledge" reference updated; 21 skills

## v21.73.0
- feat: counter.js — detect background Agent launches (run_in_background=true) and record backgroundAgentPending to wa-count.json
- feat: regressing-loop-guard.js — allow stop when backgroundAgentPending TTL (10min) is active, exempting legitimate background agent waits from the regressing stop-block

## v21.72.0
- feat: migrate-obsidian.js --generate-digest — compact AI-readable document digest written to .crabshell/moc-digest.md (≤2000 chars, topic-grouped, active docs first)
- feat: scripts/search-docs.js — BM25 full-text search across D/P/T/I/W documents with field boosts (title 3x, tags 2x, id 1.5x, body 1x)
- feat: skills/search-docs/SKILL.md — /crabshell:search-docs slash command
- feat: load-memory.js — loads moc-digest.md into session context when present; 20 skills

## v21.71.0
- feat: PRESSURE_L2/L3 content rewritten to require problem analysis + corrective plan (not just diagnostic listing)
- feat: inject-rules.js lastShownLevel tracking — full pressure text injected only on level transition, short reminder on same-level repeat
- fix: pressure-guard.js L2/L3 block messages shortened to 1-line (analysis instructions now in inject-rules, not repeated per-tool-block)
- fix: post-compact.js resets feedbackPressure.lastShownLevel on compaction (forces re-injection of full text after context clear)

## v21.70.0
- feat: lint-obsidian.js — 5-check Obsidian document linter (orphans, wikilinks, stale, frontmatter, INDEX inconsistencies)
- feat: lint skill (/crabshell:lint) — runs lint-obsidian.js with structured output
- feat: MOC pages — auto-generated Map of Content for discussion/, plan/, ticket/, investigation/ directories
- feat: discussing SKILL.md — convergence auto-apply on conclusion

## v21.69.0
- feat: Obsidian L2 integration — YAML frontmatter + wikilinks in all D/P/T/I/W skill templates
- feat: migrate-obsidian.js — universal migration script for retroactive frontmatter + wikilink conversion
- fix: light-workflow SKILL.md INDEX.md initialization logic (3-case pattern)

## 21.68.0
- fix: bailout guidance once-only — removed from inject-rules.js L2/L3 (every-prompt), kept in pressure-guard.js (once per level transition)
- feat: L3 structured self-diagnosis — mandatory sections: What I did wrong / Why it was wrong / What I will do differently

## 21.67.0
- feat: USER-MANUAL.md full update (v19→v21.67.0) — added 8 hooks, 6 guards, Pressure System section, setup skills, config options
- fix: bailout keywords now disclosed to user at L2/L3 instead of hidden
- feat: version bump checklist step 5b — USER-MANUAL.md explicit update requirement

## 21.66.0
- fix: discussing SKILL.md convergence criteria default for regressing

## 21.65.0
- feat: D/I document templates add `## Constraints` section — constraints now persist in documents for downstream reference

## 21.64.0
- fix: skill-active.json TTL expiry check — prevents Stop hook false-blocking after workflow completes

## 21.63.0
- fix: BAILOUT now resets oscillationCount to 0 (complete pressure reset)
_Note: Through v21.76.0, "complete pressure reset" excluded tooGoodSkepticism.retryCount. v21.77.0 extended BAILOUT to reset this counter too — now covering three pressure counters (feedbackPressure.level, feedbackPressure.oscillationCount, tooGoodSkepticism.retryCount) (Option A; see I058, D100)._

## 21.62.0
- feat: Model Routing table splits verification into mechanical (Sonnet) vs judgment (Opus)
- feat: Workflow selection rule — open D document prevents light-workflow recommendation
- feat: light-workflow SKILL.md pre-check for open D + Rule 7
- feat: L2/L3 pressure messages include bailout user-authority note

## 21.61.0
- feat: Discussion Convergence Criteria section — exit condition for regressing cycles
- feat: Pressure bailout keywords "봉인해제"/"BAILOUT" — instant L0 reset
- feat: regressing Rule 7 references D's Convergence Criteria for termination evaluation

## 21.60.0
- feat: role-collapse-guard.js — blocks Orchestrator source file writes during workflow when no WA launched
- feat: deferral-guard.js — warns on analysis + trailing deferral question (warn-only)
- fix: context-length patterns expanded for "세션" standalone + stoppage words + narrower English
- fix: memory-delta SKILL.md "foreground" → "wait for completion" (resolves inject text conflict)

## 21.59.0
- feat: docs-guard.js — Discussion Edit blocked during active regressing (non-discussing skills); checkDiscussionRegressingBlock() reads regressing-state.json, Approach B full file-level block
- feat: sycophancy-guard.js — context-length deferral detection (Step 0 in handleStop); CONTEXT_LENGTH_PATTERNS (KR + EN), checkContextLength(), block with /context instruction
- feat: discussing SKILL.md Rule 1 — conditional on regressing state (allow body edits pre-regressing, block during active regressing)
- feat: regressing SKILL.md Step 2.5 — pre-partitioning warning (DO NOT describe Cycle 2+ scope at parameter recommendation time)
- test: _test-docs-guard.js TC_D1–TC_D4 (Discussion Edit allow/block scenarios)
- test: _test-sycophancy-guard.js TC_CL1–TC_CL4 (context-length pattern detection)

## 21.58.0
- feat: Pressure system redesign — L2 blocks 6 tools, L3 full lockdown (all tools including TaskCreate)
- feat: Block messages include user feedback solicitation (L2: direction confirmation, L3: reflection/consensus)
- fix: counter.js TaskCreate reset gated to level < 3
- fix: hooks.json pressure-guard matcher expanded to `.*` (all tools)
- fix: PG-10 test regex alternation syntax
- fix: verify-guard.js timeout increased 30s → 60s

## 21.57.0
- feat: anti-retreat pressure rules — PRESSURE_L1 blocks "I don't know" without tool use and speculation-as-fact; PRESSURE_L2 blocks "검증 불가능" without searching, mandates sub-agent spot-checking

## 21.56.0
- feat: oscillation enforcement — sycophancy-guard.js block on first direction change (newCount >= 1, pressure-independent), block reason "Review ALL your previous responses" + "single consistent position"; REVERSAL_PATTERNS: remove 사실은, add 3 precision patterns (I'm changing approach, 다시 생각해보니, 이전 답변이 틀렸); inject-rules.js PRESSURE_L1 direction-change sentence → STOP + prior-response review mandate + "will be blocked"

## 21.55.0
- feat: Stop hook phase-specific context — block reason now includes current regressing phase, cycle number, and actionable next step via buildRegressingReminder()
- fix: WA count tracking tool_name — 'TaskCreate' → 'Agent' (counter.js was checking wrong tool name, wa-count.json never created)

## 21.54.0
- fix: I051 audit doc consistency fixes — regressing-loop-guard.js in Hook Flow 3.5 and Scripts Reference, scope-guard.js Scripts Reference, ASCII diagram Stop box expanded, STRUCTURE.md 6 new files + setup-rtk skill, CLAUDE.md 2 guard baseline entries, PROHIBITED PATTERNS 1-7→1-8, skills count 17→18

## 21.53.0
- fix: hooks.json trailing comma fix — version bump for cache refresh

## 21.52.0
- feat: WA count enforcement — classifyAgent (WA/RA), wa-count.json tracking, ticketing reset, Stop hook blocks single-WA in regressing+light-workflow, SessionStart cleanup
- feat: PARALLEL_REMINDER "parallel and multiple WAs"

## 21.51.0
- fix: PARALLEL_REMINDER — WA parallel vs WA→RA sequential distinction, Single-WA tightened to single-file mechanical only

## 21.50.0
- feat: input classification (classifyUserIntent) + DEFAULT_NO_EXECUTION + EXECUTION_JUDGMENT in inject-rules.js
- feat: completion-drive-guard.js → regressing-loop-guard.js (regex patterns removed, regressing block only)
- feat: completion-drive-write-guard.js removed
- feat: hooks.json Stop hook → regressing-loop-guard.js, PreToolUse completion-drive-write-guard entry removed
- test: _test-regressing-loop-guard.js, _test-inject-rules-classification.js (29+5 tests)

## 21.49.0
- fix: regressing Stop hook blocks instead of skips — forces autonomous execution continuation

## 21.48.0
- feat: completion drive Write/Edit guard (completion-drive-write-guard.js) — blocks code file writes with self-check prompt; .crabshell/ exempt, regressing + light-workflow bypass
- feat: 3 SKILL.md completion drive warnings (regressing, ticketing, light-workflow)
- test: 3 positive path tests for isRegressingActive and isLightWorkflowActive (15 total in suite)
- feat: PARALLEL_REMINDER rewrite — decomposition + worker-per-unit + agent default

## 21.47.0
- feat: completion-drive-guard — new Stop hook detecting autonomous forward-motion ("진행합니다/시작합니다") patterns with regressing exemption
- feat: too-good P/O/G skepticism — sycophancy-guard extension blocking all-Gap=None verification tables (max 3 retries), 4/5 column support
- feat: parallel processing reminder — inject-rules.js conditional injection during regressing or keyword-triggered prompts
- feat: regressing SKILL.md Rule 14 — question-save-continue protocol (save to T doc, assume, continue)
- feat: 39 new unit tests (completion-drive 19, too-good-pog 10, parallel-reminder 10)

## 21.46.0
- feat: 3-tier model routing — centralized T1(Opus)/T2(Sonnet)/T3(Haiku) table in project.md, SubagentStart hook injection via readModelRouting(), SKILL.md deduplication (investigating, regressing, light-workflow)

## v21.45.0
- feat: setup-rtk opt-in skill — OS detection, binary download, PATH setup, rtk init -g
- fix: investigating SKILL.md default model Sonnet→Opus (v21.15.0 error corrected)

## v21.44.0
- feat: document-first rule added to 6 skills (investigating, discussing, regressing, light-workflow, verifying + EXECUTION-PHASES.md) — 17 instances across 8 skill files
- feat: CLAUDE.md common document-first rule (project-specific section)
- refactor: load-memory.js CLAUDE_RULES trimmed — removed slop/externalize rules, kept timestamp format + memory-index ref (814→510 chars)
- fix: skill-active TTL extended 5min→15min in docs-guard.js + skill-tracker.js + test fixture
- fix: I047 INDEX.md open→concluded (bookkeeping correction)
- chore: project.md source-first editing constraint added
- chore: MEMORY.md trimmed (2,767→1,229 chars), CLAUDE.md user section compressed (3,549→1,886 chars)
- chore: verification manifest AC-2/AC-3 updated (slop/externalize→timestamp/memory-index), AC-6 updated to 21.43.0

## v21.43.0
- feat: investigating SKILL.md — orchestrator document update rule (Step 5/6/7 must Edit placeholder sections with actual findings + DOCUMENT UPDATE RULE)
- feat: planning SKILL.md — Rule 9 orchestrator fallback (Read P doc → check placeholder → Edit if still present); template placeholder text clarified
- feat: ticketing SKILL.md — Rule 10 orchestrator fallback (Read T doc → check placeholder → Edit if still present); template placeholder text clarified
- feat: light-workflow SKILL.md — on-completion document check step (verify no placeholder/unfilled sections before marking done)

## v21.42.0
- feat: inject-rules.js PRESSURE_L1 — oscillation-awareness text (state what changed and why before direction change)
- feat: inject-rules.js PRESSURE_L2 — stronger oscillation-awareness text (CRITICAL: state previous position + justifying evidence)
- feat: inject-rules.js PROHIBITED PATTERNS #8 — direction change without stated reasoning rule
- feat: inject-rules.js updateFeedbackPressure — oscillationCount field initialized to 0 (AC-5)
- feat: sycophancy-guard.js — checkReversalPhrases() with 14 patterns (8 English + 6 Korean), protected zone stripping via stripProtectedZones()
- feat: sycophancy-guard.js — oscillationCount read/increment (getOscillationCount, incrementOscillationCount) backed by memory-index.json
- feat: sycophancy-guard.js Stop hook — oscillation blocking: reversalCount > 0 → increment; count >= 3 AND pressure >= 1 → exit 2 with Direction Change Check message

## v21.41.0
- feat: planning SKILL.md — document-first rule added to Steps A/B/C (write to P doc BEFORE reporting)
- feat: ticketing SKILL.md — document-first rule added to Steps A/B (Step C already had it)
- feat: regressing-guard.js — IA-2 block: validates P document agent sections (Analysis Results, Review Results, Intent Check) non-empty before allowing ticket writes; structural emptiness check with parenthetical placeholder detection
- fix: verify-guard.js V002 — bare `node` in execSync replaced with `process.execPath` (Windows compatibility)
- feat: planning + ticketing SKILL.md — passive placeholder "(Appended after agent execution)" replaced with actionable instructions
- test: _test-regressing-guard.js — 7 tests (passthrough, planning gate, ticketing gate, empty block, populated allow, old placeholder block, non-ticket allow)
- test: _test-regressing-guard-edge-cases.js — 14 edge-case tests (absent heading, new placeholder, null planId, fail-open paths)

## v21.40.0
- fix: docs-guard.js — remove dead code (INDEX.md check in checkInvestigationConstraints, superseded by main() early return in v21.37.0)
- feat: CLAUDE.md version bump checklist — add source repo .claude-plugin/plugin.json as explicit step (7)
- feat: ticketing/SKILL.md Step B — Skeptical calibration bullet after Devil's Advocate
- feat: ticketing/SKILL.md Step 4 template — Edge-case coverage note in Acceptance Criteria section
- test: TC7g updated to match new checkInvestigationConstraints behavior (INDEX.md exclusion is main() responsibility)

## v21.39.0
- test: _test-extract-delta.js — 15 tests for extractDelta, markMemoryUpdated, cleanupDeltaTemp, markDeltaProcessing, markMemoryAppended
- test: _test-append-memory.js — 7 subprocess tests for append-memory.js (missing summary, empty, valid, logbook create/accumulate, cleanup)
- test: _test-memory-rotation.js — 10 tests for checkAndRotate (absent, threshold, carryover, archive name, index update, lock, custom config)

## v21.38.0
- feat: path-guard.js — block direct Write/Edit on skill-active.json; 3 new tests (114 total)
- feat: ticketing/SKILL.md Step C — document-first rule; remove trailing append line
- feat: inject-rules.js — calm-framing: PRESSURE_L1→Calibration Check, L2→Pattern Reset, L3→Diagnostic Mode, EMERGENCY_STOP→DIAGNOSTIC RESET
- feat: sycophancy-guard.js — calm-framing: "Sycophancy pattern" → "Agreement pattern", "you MUST" → "Close the gap", updated pressureHint L1/L2/L3 labels
- fix: counter.js — lock early return + ensureDir before acquireIndexLock (fail-open on lock contention)

## v21.37.0
- fix: docs-guard.js — INDEX.md early return before skill-active check (bypasses TTL check for listing files)
- test: _test-docs-guard.js — 3 new tests (TC5c, TC5d, TC5e), 18 total

## v21.36.0
- feat: RA Deletion Check — mandatory `git diff` scan before verification in ticketing and light-workflow
- feat: Evidence Gate expanded from 5-checkbox to 6-checkbox (added unintended deletion check)
- feat: fallback paths for empty diff (HEAD~1, git show, N/A with reason)

## v21.35.0
- fix: docs-guard.js — exclude INDEX.md from investigation Constraints check (was blocking investigation/INDEX.md edits)
- test: _test-docs-guard.js — 2 new tests (TC5b subprocess + TC7g unit), 15 total

## v21.34.0
- feat: delta-summarizer converted from foreground blocking to background non-blocking via Agent tool `run_in_background: true`
- feat: SKILL.md (memory-delta) rewritten with Phase A (foreground launch) + Phase B (background completion)
- feat: inject-rules.js DELTA_INSTRUCTION changed from BLOCKING to NON-BLOCKING
- feat: extract-delta.js — markDeltaProcessing() function + mark-processing CLI command
- feat: memory-index.json deltaProcessing flag (set in Phase A, cleared in cleanup) to prevent double-trigger

## v21.33.0
- fix: verification-sequence.js isTestExecution() node.exe pattern — `\bnode\s+` → `\bnode(?:\.exe)?["']?\s+` (Windows full path with quotes support)
- fix: sycophancy-guard.js TEST_EXECUTION_PATTERNS — same node.exe pattern fix
- test: _test-verification-sequence.js — 5 new test cases (34 total)

## v21.32.0
- feat: sycophancy-guard.js — pressure-aware graduated strictness (L0=default, L1=rethink warning, L2=PARTIAL blocks+structural ignored, L3=behavioral evidence override), reads feedbackPressure.level from memory-index.json
- feat: pressureHint() — pressure-aware block message helper
- feat: PRESSURE_L1/L2/L3 texts — 5 behavioral rules (no blind agreement, don't act immediately, rethink, find middle ground, verify)
- feat: sycophancy-guard.js — quote stripping added to stripProtectedZones
- feat: inject-rules.js — Korean/English profanity patterns added to NEGATIVE_PATTERNS
- test: _test-sycophancy-pressure.js — 20 tests for pressure-sycophancy integration

## v21.31.0
- feat: docs-guard.js — investigation document `## Constraints` section enforcement (blocks Edit without Constraints, allows first Write)
- feat: _test-docs-guard.js — 13 tests (subprocess + unit) for Constraints enforcement
- test: `claude -p --system-prompt` L1 test for background memory (reentrancy limitation documented)

## v21.30.0
- feat: EXECUTION-PHASES.md Phase 9 — Evidence Gate upgraded to 5-checkbox BLOCKING (harmonized with SKILL.md)
- feat: ANALYSIS-PHASES.md Phase 0.7 — Parameter Recommendation step (agent count, specialist roles, model tier)
- feat: SKILL.md 11-Phase → 12-Phase Workflow (includes Phase 0.7)

## v21.29.0
- feat: light-workflow SKILL.md — Pre-Response Output Scan (PROHIBITED PATTERNS 7-item), L1-L4 Observation Resolution Levels, Evidence Gate 5-checkbox BLOCKING
- feat: ANALYSIS-PHASES.md — Constraint Presentation in Phase 1, Devil's Advocate check, RA/WA Cross-Reference anchor, Coherence Check for single-reviewer in Phase 4
- feat: EXECUTION-PHASES.md — Phase 8 Escalation Protocol cross-reference, W document 9-section completion alignment
- fix: SKILL.md "On completion" aligned with 9-section W template

## v21.28.0
- feat: light-workflow SKILL.md — Workflow Selection section (≤5/6-7/8+ decision matrix, mandatory scope estimate)
- feat: light-workflow SKILL.md — W document 9-section template + 6 rejection criteria (replaces 4-field template)
- feat: light-workflow SKILL.md — Mid-Execution Escalation Protocol (>7 files or shared convention → STOP)
- feat: CLAUDE.md ADDITIONAL RULES — workflow selection criteria + urgency signal handling rule
- fix: verification manifest AC-6 stale version (21.23.0 → 21.27.0)

## v21.27.0
- fix: ARCHITECTURE.md stale comment — DELTA foreground trigger restored note (was incorrectly stating "removed v21.23.0")
- chore: D065 concluded, P093 done, regressing state cleaned

## v21.26.0
- revert: inject-rules.js — restore DELTA_INSTRUCTION, checkDeltaPending(), hasPendingDelta context injection (foreground DELTA detection mechanism)
- revert: hooks.json — remove delta-background.js PostToolUse hook entry
- reason: claude -p subprocess loads full plugin context (34K+ tokens), causing Haiku to follow skill instructions instead of summarizing; --bare flag breaks OAuth auth; reverted to proven foreground DELTA detection via inject-rules.js

## v21.25.0
- fix: delta-background.js — direct Anthropic API call replaced with `claude -p` subprocess (fixes broken Haiku summarization under subscription auth)
- fix: hooks.json — delta-background entry changed from `async:true` to `asyncRewake:true` (prevents ghost response on rewake)
- fix: 17 hook scripts — added `CRABSHELL_BACKGROUND=1` early-exit guard (prevents plugin pollution during background execution)
- feat: _test-delta-background.js — 4 new tests covering subprocess execution, CRABSHELL_BACKGROUND guard, asyncRewake behavior (14 tests total)

## v21.24.0
- feat: proactive constraint presentation in investigating/discussing skills (project + inferred)
- feat: worklog (W) document system for light-workflow tracing
- docs: D/P/T/I/W 5-document system

## v21.23.0
- feat: async background delta processing via delta-background.js (Haiku API + raw fallback)
- feat: task constraint confirmation in investigating and discussing skills
- refactor: remove CRABSHELL_DELTA foreground trigger from inject-rules.js
- perf: delta processing no longer consumes model turns (async PostToolUse hook)

## v21.22.0
- refactor: inject-rules.js readProjectConcept — replace inline project.md reading with readProjectConcept() from shared-context.js
- fix: inject-rules.js RULES + PROHIBITED PATTERNS — translate Korean descriptive text to English (detection regex patterns preserved)

## v21.21.0
- feat: PreCompact hook — inject memory preservation instructions into compaction prompt
- feat: PostCompact hook — compaction event logging and regressing state preservation
- feat: SubagentStart hook — inject project constraints + rules into sub-agents
- feat: shared-context.js — extract shared constants/functions for cross-hook reuse
- feat: project.md constraints section for project-specific constraint injection
- perf: async:true on skill-tracker and doc-watchdog record hooks for latency reduction

## v21.20.0
- feat: CLAUDE.md Type B/C metacognitive rules → behavioral trigger-action rewrites (R1 HHH, R2 Anti-Deception, R9, R10, R16, R22, R25, R30, R36)
- feat: VIOLATIONS section removed (redundant with PROHIBITED PATTERNS)
- feat: SCOPE DEFINITIONS consolidated (9→8 entries, interceptor keywords preserved + positive framing)
- feat: UNDERSTANDING-FIRST simplified (abstract gap-theory → concrete "list uncertainties")
- feat: REQUIREMENTS expanded (delete 3-step, P/O/G mandate, factual claim evidence)
- feat: PROBLEM-SOLVING concrete 3-try escalation trigger
- feat: Verification Checklist replaces abstract Contradiction Detection (3 concrete checks)
- feat: COMPRESSED_CHECKLIST fully synchronized with new rules + "Output scan" footer

## v21.19.0
- feat: CLAUDE.md R4 "Completion Drive" → "Scope Preservation" behavioral rule (trigger-action, quantity tracking, "시간" 핑계 금지)
- feat: CLAUDE.md R26 "INTERFERENCE PATTERNS (self-monitor)" → "PROHIBITED PATTERNS (check your output before sending)" — 7 output-scannable patterns replacing metacognitive self-monitoring
- feat: COMPRESSED_CHECKLIST item 4 updated to match Scope Preservation rule
- feat: scope-guard.js — new Stop hook detecting scope reduction (user quantity N vs response count M, "둘 다"/"전부"/"both"/"all" + reduction language detection)
- feat: transcript-utils.js getLastUserMessage() — extracts last human message from transcript JSONL
- feat: _test-scope-guard.js — 20 integration tests for scope-guard
- feat: hooks.json — scope-guard Stop hook registered (9th guard hook)
- research: I040 investigation (6 Opus agents) — LLM metacognition rules structurally inadequate; 7-tier rule effectiveness hierarchy established

## v21.18.0
- feat: doc-watchdog.js — FSM for document-update omission prevention: record (PostToolUse, tracks code edits), gate (PreToolUse, soft warning via additionalContext when threshold exceeded during regressing), stop (Stop hook, blocks session end when regressing active + ticket has no work log entry since last code edit)
- feat: _test-doc-watchdog.js — 12 integration tests for all three modes
- feat: DOC_WATCHDOG_FILE / DOC_WATCHDOG_THRESHOLD constants added to constants.js
- feat: hooks.json — 3 new entries: PostToolUse record, PreToolUse gate (after verification-sequence gate, before pressure-guard), Stop (after sycophancy-guard)

## v21.17.0
- feat: /status healthcheck skill — reports plugin state with ✓/!/✗ indicators
- fix: marketplace.json version drift corrected (was 21.15.0)

## v21.16.0
- fix: verify-guard hybrid approach — Write to new file (creation) skips verification, Write to existing file + Edit enforce 3-stage check (fs.existsSync-based)
- feat: _test-verify-guard.js — 7 integration tests for verify-guard Write/Edit distinction

## 21.15.0
- fix: regressing/investigating SKILL.md — actually include Step 2.5/3.5 Parameter Recommendation content (missing from v21.14.0 commit)

## 21.14.0
- feat: regressing SKILL.md — Parameter Recommendation step added (users specify optimization target before cycle loop begins)
- feat: investigating SKILL.md — Parameter Recommendation step added (users confirm investigation scope/sources before agent work begins)

## 21.13.0
- feat: regressing/planning/ticketing SKILL.md Phase-based multi-agent rewrite — WA-RA pair removed, Loop structure (verify→gap→plan→ticket→implement→verify), Machine Verification priority (Phase 2.9), iteration cap (default 10) + stall detection, Verify Agent Independence Protocol, anti-pattern table expanded to 11 entries, cycle→iteration terminology
- feat: inject-rules.js RULES constant — cycle→iteration in Workflows rule

## 21.12.0
- feat: checkTicketStatuses(projectDir) — reads regressing-state.json ticketIds, checks .crabshell/ticket/INDEX.md for "todo" or "in-progress" statuses, injects warning into additionalContext on UserPromptSubmit; fail-open (returns null on missing files/parse errors); backward compat for singular ticketId field
- feat: _test-inject-rules.js — 114 tests (was 110): checkTicketStatuses (4: todo-warning/all-done-null/no-regressing-null/missing-index-null)

## 21.11.0
- feat: log-guard.js validatePendingSections() — blocks ticket terminal transitions (done/verified) when Execution Results (Work Agent), Verification Results (Review Agent), or Orchestrator Evaluation sections still contain "(pending)"; only applies to tickets (P\d{3}_T\d{3}), discussions/plans/investigations are not checked; runs after validateLogForTerminal() passes using already-read document content
- feat: _test-log-guard.js — 77 tests (was 67): validatePendingSections unit tests (7: all-pending/single-pending/filled-sections/discussion-skip/plan-skip/null-content/no-sections), pending integration tests (3: pending-blocks/filled-allows/discussion-not-checked)

## 21.10.0
- feat: pruneOldL1() — deletes .l1.jsonl files >30 days old from sessions/ (local-time calendar day comparison matching compress(), YYYY-MM-DD and YYYYMMDD format parsing via regex, fail-open on permission errors), called in final() after L1 creation but before delta extraction, exported for testing
- feat: refineRawSync offset mode — accepts optional startOffset byte parameter, reads only new bytes via fs.openSync/readSync, appends to existing L1 output, returns { lineCount, newOffset } object (backward compatible: no-offset returns plain number); edge cases: partial JSON line at boundary skipped to next newline, offset beyond file size resets to 0, empty file returns 0, single line no newline skipped, offset at exact EOF returns 0
- feat: lastL1TranscriptOffset tracking in memory-index.json — counter.js check() passes offset to refineRawSync, updates after each incremental L1 creation, eliminates O(n^2) full-transcript re-reads every 15 tool calls
- fix: check() session-aware L1 reuse — finds existing L1 for current sessionId to append via offset instead of creating new L1 each interval (which caused only latest increment to be kept); new sessions (no existing L1) start from offset=0
- fix: final() clears lastL1TranscriptOffset and lastL1TranscriptMtime inside acquireIndexLock — ensures next session starts fresh from offset=0, prevents stale offset from carrying across sessions
- fix: pruneOldL1 date parsing — uses local-time Date constructor `new Date(year, month, day)` matching compress() behavior instead of `new Date("YYYY-MM-DD")` which creates UTC midnight (timezone mismatch caused boundary test failures)
- feat: _test-counter.js — 102 tests (was 67): pruneOldL1 (6), offset mode (4), export (1), L1 pruning edges (7), offset edges (8), integration (10: prune-doesn't-delete-today/search-after-prune/delta-after-prune/offset-in-lock/final-no-offset/final-clears-offset/prune-before-delta-order/session-L1-reuse/new-session-offset-0/offset-clear-in-lock)

## 21.9.0
- feat: RULES constant compressed 14,153→5,392 chars (62% reduction) — information architecture restructured: scope definitions collapsed to 1-liners, examples removed from Understanding-First and Verification-First, problem-solving merged to 2-sentence block, principles shortened, additional rules restored (lessons/session-restart/work-log/documents/version-bump) in compressed form
- feat: COMPRESSED_CHECKLIST compressed 1,375→703 chars (49% reduction) — 8 items (was 10), interference alert shortened

## 21.8.0
- feat: path-guard.js shell variable resolution — resolves $CLAUDE_PROJECT_DIR, $PROJECT_DIR, $HOME, $USERPROFILE, ~ before validation; blocks unresolved vars ($RANDOM, $FOO) + subshell patterns ($(), backticks) targeting .crabshell/; fail-closed for unknown vars (was fail-open); added resolveShellVariables, hasUnresolvedVariables, require.main guard + 6-function exports
- feat: _test-path-guard.js — 111 tests (was 29): 55 subprocess tests (Read/Grep/Glob/Bash, parent traversal, quoted paths, shell var resolution, unknown var blocking, mixed paths, non-.crabshell paths, backtick/subshell), 56 unit tests (hasShellVariable 10, resolveShellVariables 12, hasUnresolvedVariables 7, checkPath 16, resolveDotsInPath 5, extractMemoryPathsFromCommand 5, exports 6 — known var resolution, unknown var blocking, subshell/backtick, mixed paths, non-.crabshell exclusion, projectDir=homedir edge case)
- fix: marketplace.json — description updated to match current plugin scope (memory+guards+workflows), metadata description fixed (Memory Keeper→Crabshell), keywords updated
- fix: plugin.json — description and keywords updated to match current plugin scope
- chore: delete hooks/run-hook.cmd zombie file, remove from STRUCTURE.md

## 21.7.0
- feat: counter.js conditional exports — getCounter, setCounter, getConfig, cleanupDuplicateL1, dedupeL1, parseArg, compress (require.main guard)
- feat: _test-counter.js — 67 tests covering exports (7 functions + exclusion check), getCounter/setCounter (8 unit tests incl. corrupt/missing/zero/nofield), getConfig (3: defaults+project+corrupt), parseArg (7: key=value/missing/empty/equals-in-value/first-match), cleanupDuplicateL1 (6: dedup/diff-session/empty/invalid-json/larger-existing), dedupeL1 (3: dedup/no-dup/no-dir), compress (4: archive-old/keep-recent/ignore-prefixed/empty), subprocess check (5: increment/multi/interval-reset/custom-interval/below-interval), TaskCreate pressure (4: reset/no-pressure/L3/L0-noop), Skill phase advancement (7: planning/discussing/ticketing/non-match/no-state/non-skill/inactive), edge cases (6: no-dir/corrupt-counter/corrupt-index/empty-hookdata/no-session/empty-session), subprocess usage+reset (2), locking structural (6: counter/inject-rules/load-memory/constant/different-from-lock-file), module structure (3: guard/switch-inside/exports)
- feat: acquireIndexLock/releaseIndexLock for memory-index.json writes — counter.js check() wrapped in try/finally, counter.js final() delta write locked, inject-rules.js writeJson locked, load-memory.js pressure decay converted to writeJson+locked
- feat: INDEX_LOCK_FILE (.memory-index.lock) constant — separate from .rotation.lock to avoid deadlock with checkAndRotate()
- fix: counter.js check() pressure reset — replaced raw fs.writeFileSync+JSON.parse with readIndexSafe+writeJson

## 21.6.0
- feat: .gitattributes — enforce LF line endings for .sh, .js, .json, .md files
- feat: inject-rules.js exports expanded — checkEmergencyStop, syncRulesToClaudeMd, checkDeltaPending, checkRotationPending, buildRegressingReminder, getRelevantMemorySnippets, extractKeywords, parseMemorySections, stripCodeBlocks, EMERGENCY_KEYWORDS, NEGATIVE_PATTERNS, NEGATIVE_EXCLUSIONS
- feat: _test-inject-rules.js — 110 integration tests covering exports, emergency stop, delta+rotation shared storage root, CLAUDE.md sync (key sections, marker preservation, legacy migration, re-sync), regressing reminder (all 5 phases, backward compat ticketId, stale warning, inactive/missing fields), logbook.md date-header parsing, Korean+English mixed keyword extraction, subprocess execution (valid JSON output, context items, emergency stop), feedback pressure escalation+decay, code block stripping

## 21.5.0
- feat: pressure detection exclusion architecture fix — exclusions now strip/neutralize matched text instead of early-return, preventing false negatives when diagnostic phrases co-occur with real complaints
- feat: narrowed Pattern 6 (`왜 이렇게` → `왜 이렇게 (해|하|했|한|해놨|만들|만든)`), expanded Pattern 2 suffix (`잘못하고`), widened `break(ing|s)` pattern (removed `you` prefix requirement)
- feat: 8 diagnostic exclusion patterns (`뭔가.*잘못`, `잘못된 게 뭔지`, `what('s|is) wrong`, `went wrong`, `도대체 왜`, `잘못된 것 같`, `뭐가.*잘못된거지`, `is this wrong`)
- feat: SessionStart pressure decay — decays pressure to level 1 (not full reset to 0), preserving alertness across sessions
- feat: PRESSURE_L1/L2/L3 rewritten as self-directed LLM self-check (no "ask user to confirm", no "What did I get wrong?")
- feat: inject-rules.js exports `detectNegativeFeedback` and `updateFeedbackPressure` for testing (main() guarded with `require.main === module`)
- feat: _test-feedback-detection.js — 66 tests covering AC-1 through AC-9 (exclusion strip, agentive narrowing, breaking, diagnostics, pressure decay, self-directed messages, exports, regression, false positives, code block stripping)

## 21.4.0
- feat: log-guard.js dual-trigger D/P/T log enforcement — blocks INDEX.md terminal status changes (→done/verified/concluded) without document log entries, blocks new cycle documents without previous cycle logs in regressing
- feat: _test-log-guard.js — 67 tests covering both guard triggers
- feat: hooks.json — log-guard at position 4/8 in PreToolUse chain (Write|Edit matcher)
- guard count: 7→8

## 21.3.0
- feat: /verifying manifest populated with v21 feature entries (V001-V004) — verification-sequence gate, sycophancy claim detection, pressure-guard L3 Read block, L1-L4 hierarchy in CLAUDE.md
- analysis: guard consolidation (IA-6) — 4 PreToolUse Write|Edit guards kept separate (independent fail-open isolation, different dependencies, concurrent execution via hook system)
- docs: Known Limitations section in ARCHITECTURE.md — Stop hook text block gap (sycophancy in early blocks invisible), PreToolUse only catches Write|Edit not Read/Grep/Glob/Bash

## 21.2.0
- feat: L1-L4 observation resolution hierarchy added to VERIFICATION-FIRST section in inject-rules.js RULES
- feat: verifying SKILL.md manifest schema expanded with level, steps[], observation fields

## 21.1.0
- feat: sycophancy-guard verification claim detection — 4-tier classification (phantom/inflated/premature/overclaim), negation defense, protected zones, short response exemption
- feat: pressure-guard L3 expansion — blocks Read/Grep/Glob/Bash/Write/Edit (was Write/Edit only), .crabshell/.claude exemption for all tools including Bash command inspection
- feat: PRESSURE_L3 inject-rules.js text reframed from CRITICAL/BLOCKED to expertise/consensus guidance with context inoculation
- feat: _test-sycophancy-claim-detection.js — verification claim detection test suite

## 21.0.0
- feat: verification-sequence.js — dual-mode PostToolUse state tracker + PreToolUse gate (source file edit→test→commit enforcement, edit-grep cycle detection)
- feat: transcript-utils.js — shared stdin/transcript/path utilities extracted from sycophancy-guard.js
- feat: hooks.json — verification-sequence record (PostToolUse .*) + gate (PreToolUse Write|Edit|Bash), PreToolUse order optimized (path-guard first, sycophancy-guard last)
- feat: _test-verification-sequence.js — 30 tests covering source file detection, test execution detection, gate behavior, edit-grep cycles, integration flows

## 20.7.0
- sycophancy-guard dual-layer: removed 100-char exemption, added PreToolUse mid-turn transcript parsing
- Fixed 5 stale test expectations in _test-sycophancy-guard.js (structural evidence should BLOCK, not ALLOW)
- Added PreToolUse integration test suite (_test-sycophancy-pretooluse.js, 17 tests)
- Added manifest behavioral test script (_test-sycophancy-guard-manifest.js)

## 20.6.0
- feat: memory.md → logbook.md rename across all docs, skills, and commands
- feat: memory-delta SKILL.md Step 4 rewritten to use append-memory.js via Bash CLI (no direct Write to logbook.md)

## 20.5.0
- feat: counter file separation — counter.json replaces memory-index.json counter field, migration on init, getDefaultIndex() cleaned
- feat: extract-delta.js CLI — mark-appended command sets memoryAppendedInThisRun flag, cleanup also clears memoryAppendedInThisRun
- feat: memory-delta SKILL.md Steps 4-6 rewritten to use Bash CLI calls to extract-delta.js instead of Read/Write tools on memory-index.json

## 20.4.0
- feat: sycophancy-guard evidence type split — behavioral (execution/test output) vs structural (grep/read) evidence, distinct block messaging for structural-only cases
- feat: inject-rules.js positional optimization — COMPRESSED_CHECKLIST before project concept, predict/verify items promoted to #1/#2, verification reminder appended to context

## 20.3.0
- feat: path-guard blocks Edit on memory.md (append-only enforcement)
- feat: verify-guard requires at least 1 behavioral (direct type) AC in manifest before allowing Final Verification
- feat: sycophancy-guard pattern update — "맞다." Korean + "Correct." "Right." English patterns

## 20.2.0
- feat: delta foreground conversion — remove background delta-processor agent, promote foreground flow to primary in memory-delta SKILL.md
- feat: TZ_OFFSET auto-injection — inject-rules.js computes timezone offset and adds to context for delta timestamp generation
- remove: agents/delta-processor.md deleted (background agent no longer needed)

## 20.1.0
- feat: D/P/T/I documents consolidated under .crabshell/ — docs/{discussion,plan,ticket,investigation}/ → .crabshell/{discussion,plan,ticket,investigation}/
- refactor: docs-guard.js, verify-guard.js, regressing-guard.js, pressure-guard.js — all regex patterns updated for .crabshell/ paths
- refactor: 4 SKILL.md files (discussing, planning, ticketing, investigating) — all path references updated
- feat: init.js auto-creates .crabshell/{discussion,plan,ticket,investigation}/ directories on SessionStart
- refactor: inject-rules.js RULES string — `docs/ protection` → `D/P/T/I protection` under .crabshell/
- feat: constants.js — DISCUSSION_DIR, PLAN_DIR, TICKET_DIR, INVESTIGATION_DIR constants added

## 20.0.0 (BREAKING)
- **RENAME**: memory-keeper → crabshell. Plugin name, skill prefix, log tags all changed.
- **PATH MIGRATION**: `.claude/memory/` → `.crabshell/`. Auto-migration on SessionStart for legacy projects.
- refactor: STORAGE_ROOT constant + getStorageRoot() centralization — all 18 scripts use unified path resolution
- feat: init.js auto-migration (copyDirRecursive .claude/memory/ → .crabshell/memory/, .claude/lessons/ → .crabshell/lessons/, .claude/verification/ → .crabshell/verification/)
- feat: .gitignore auto-add .crabshell/, .crabshell/README.md auto-generation
- refactor: path-guard.js rewritten for .crabshell/ paths (28 tests pass)
- refactor: [MEMORY_KEEPER*] → [CRABSHELL*] log tags, Memory Keeper → Crabshell branding
- refactor: memory-keeper: → crabshell: skill prefix in all skills/scripts
- remove: save-memory session file generation (unused, auto-save covers this)
- feat: project.md injection expanded to 10 lines/500 chars (v19.56.0)
- feat: CLAUDE_RULES practical guidelines — AI slop avoidance + config externalization (v19.56.0)
- feat: delta-processor Read+Write only — no Bash dependency (v19.55.0)

## 19.56.0
- feat: project.md injection expanded to 10 lines/500 chars, CLAUDE_RULES practical guidelines (AI slop avoidance, config externalization)

## 19.55.0
- feat: delta-processor Bash dependency removal — all 5 Bash steps replaced with Read+Write tool operations, JSON content-based lock protocol, inline timestamp generation with TZ_OFFSET, memoryAppendedInThisRun flag guard, memory-delta SKILL.md foreground fallback also Bash-free, orphaned Node.js/Script path sections removed

## 19.54.0
- feat: contradiction detection as formal verification role — 3-level framework (Local/Related pipeline/System-wide) in VERIFICATION-FIRST section, pipeline contradiction scan method added to ticketing/planning/regressing coherence verification

## 19.53.0
- fix: Bash escaping/permission — 9 files fixed (setup-project, memory-delta, delta-processor, save-memory, memory-autosave), `cat`/`find`→Read tool, `{SUMMARY}` shell injection→append-memory.js script, `!fs.existsSync`→`mkdirSync({recursive:true})`
- feat: regressing Loop→Convergence — `for 1..N`→`repeat until convergence or cap`, `Cycle X/Y`→`Cycle X (cap: Y)`, `[regressing: N cycles]`→`[regressing: cap N]`, N is safety cap not target
- feat: feedback assessment-mode detection — 10 new patterns (5 Korean + 5 English) for meta-cognitive criticism ("이해를 안하고", "you don't understand", etc.)

## 19.52.0
- feat: setup-project skill — auto-generates project.md from package.json/README.md for per-prompt drift prevention
- fix: counter.js memory-set path bug — was writing to {root}/project.md instead of {root}/.claude/memory/project.md
- refactor: remove architecture.md/conventions.md — SessionStart-only, useless after compaction, never per-prompt injected

## 19.51.0
- feat: regressing skill — default 10 cycles (no asking), early termination on convergence, 10-cycle checkpoint for defaulted N, userSpecifiedN state field, "operational steps as separate cycles" anti-pattern, sequential tasks belong in same cycle as code change (CLAUDE.md + SKILL.md)

## 19.50.0
- feat: feedback pressure detection system — L0-L3 escalating intervention with mechanical Write/Edit blocking at Level 3
- feat: pressure-guard.js PreToolUse hook — blocks direct editing when 3+ consecutive negative feedback detected, requires Task delegation
- feat: inject-rules.js negative feedback detection — 17 Korean/English patterns with 6 exclusions, code block stripping, pressure state tracking in memory-index.json
- feat: counter.js TaskCreate pressure reset — delegates work to fresh agent context, automatically resets pressure to L0

## 19.49.0
- feat: per-prompt project concept anchor — reads project.md and injects into additionalContext for drift prevention
- refactor: extract 11 agent orchestration rules to .claude/rules/agent-orchestration.md (always loaded, structural separation)
- refactor: reduce emphasis markers 19→5 (MUST/NEVER/CRITICAL/PROHIBITED on safety-critical rules only)
- refactor: remove 5 redundant negation clauses where positive framing already present

## 19.48.0
- refactor: lossless compression of RULES + COMPRESSED_CHECKLIST — 8 edits preserving all rule semantics (CLAUDE.md 169→161 lines, CHECKLIST scope defs removed, directive merges, interference merge, agent pairing/coherence/overcorrection compression)

## 19.47.0
- feat: PROBLEM-SOLVING PRINCIPLES — Constraint Reporter (report constraints, never recommend surrender) + Cross-Domain Translation (characterize problem structure before same-domain tool substitution)
- feat: SCOPE DEFINITIONS failure-context reframes for "Prefer action" and "Simplest approach"
- feat: COMPRESSED_CHECKLIST items 9-10 + interference alert expansion for surrender/substitution patterns

## 19.46.0
- fix: replace Bash write/delete with Node.js fs in all SKILL.md files — 6 locations still using Bash for file operations instead of Node.js fs

## 19.45.0
- feat: sycophancy-guard context-aware detection with position-based evidence — zone stripping, evidence expansion, 2-pass position detection

## 19.44.0
- fix: path-guard regex handles spaces in quoted paths — two-phase extraction method for both quoted and unquoted paths

## 19.43.0
- fix: remove ensureGlobalHooks() from load-memory.js — was auto-registering duplicate hooks in global ~/.claude/settings.json on every SessionStart

## 19.42.0
- feat: lessons skill enforces actionable rule format — Problem/Rule/Example template, prohibits reflective narratives and abstract principles

## 19.41.0
- fix: replace Bash rm with Node fs.unlinkSync in clear-memory skill and delta-processor agent to avoid sensitive file permission prompts

## 19.40.0
- chore: remove orphaned verifying-called.json flag code from skill-tracker, load-memory, constants

## 19.39.0
- feat: verify-guard deterministic execution — execSync runs run-verify.js directly, blocks on FAIL
- feat: P/O/G Type column (behavioral/structural) with Evidence Gate behavioral≥1 check
- feat: IA Source Mapping Table in discussing skill for regressing mode

## 19.38.0
- Fix: HOOK_DATA fallback for path-guard.js and regressing-guard.js
- Fix: sync-rules-to-claude.js duplicate MARKER_START header

## 19.37.0
- Feat: search-memory CLI enhancements — `--regex` flag, `--context=N`, `--limit=N` options; L1 structured output with entry/context display; increased default display limit to 20

## 19.36.0
- Fix: sycophancy-guard.js HOOK_DATA fallback — guard failed silently when invoked through hook-runner.js (global settings path) because stdin was already consumed; added HOOK_DATA env var check matching pattern used by all other guard scripts

## 19.35.0
- Feat: delta-processor background agent — non-blocking delta processing (summarize + validate + append + mark-updated + cleanup)
- Feat: memory-delta SKILL.md rewritten to use delta-processor with run_in_background, lock file check, foreground fallback
- Feat: DELTA_PROCESSING_LOCK + DELTA_LOCK_STALE_MS constants for race condition prevention

## 19.34.0
- Feat: verify-guard PreToolUse hook — block Final Verification writes to ticket files without prior /verifying run call
- Feat: skill-tracker extension — detect /verifying run calls and write verifying-called.json flag (create vs run distinction)
- Feat: "Verification tool N/A:" exception for projects where verification tools are impractical
- Feat: ensureGlobalHooks registers verify-guard (PreToolUse Write|Edit) in settings.json
- Feat: Session start cleanup for verifying-called.json (load-memory.js)

## 19.33.0
- Feat: docs-guard PreToolUse hook — block Write/Edit to docs/{discussion,plan,ticket,investigation}/ without active skill flag
- Feat: skill-tracker PostToolUse hook — set skill-active flag on Skill tool calls (discussing, planning, ticketing, investigating, regressing, light-workflow, verifying)
- Feat: TTL-based flag cleanup (5min expiry) + session start cleanup in load-memory.js
- Feat: ensureGlobalHooks registers docs-guard (PreToolUse Write|Edit) + skill-tracker (PostToolUse Skill) in settings.json

## 19.32.0
- Feat: RA pairing enforcement (WA N = RA N), concrete coherence verification methods (4 methods, minimum 2 required), overcorrection SCOPE DEFINITIONS framing

## 19.31.0
- Feat: PreToolUse path-guard hook — block Read/Grep/Glob/Bash targeting wrong .claude/memory/ path, including Bash command string inspection

## 19.30.0
- Feat: Best practices fixes — P/O/G unification, R→I stale refs, stop_hook_active guard, regressing-guard JSON block, RA Independence Protocol

## 19.29.0
- Feat: Stop hook sycophancy guard — detect agreement-without-verification patterns in Stop responses, block with re-examination instruction
- Feat: Hook registration in hooks.json + ensureGlobalHooks() for sycophancy-guard.js

## 19.28.0
- Feat: Ticket execution ordering guide — dependent tickets sequential, independent tickets parallel
- Feat: Final coherence verification for regressing execution quality (D025)

## 19.27.0
- Feat: COMPRESSED_CHECKLIST coherence — multi-WA items deduplicated, checklist ordering aligned with RULES structure
- Feat: Regressing 4-factor evaluation — Review Agent evaluates correctness, completeness, coherence, improvement-over-previous

## 19.26.0
- Feat: Regressing execution quality — result improvement cycles with delta-based feedback
- Feat: Multi-WA perspective diversity — multiple Work Agents with distinct approaches per ticket
- Feat: 4-factor coherence evaluation — verify changes are coherent, not just individually correct
- Feat: /verifying IA anchor — verification tool intent preserved as read-only evaluation criterion
- Feat: Anti-sycophancy framing — Review Agent prompt explicitly counters agreement bias

## 19.25.0
- Feat: Regressing 1:N Plan:Ticket — `ticketId` → `ticketIds` array in regressing-state.js with backward compat
- Feat: Execution/feedback phases display all ticket IDs; feedback synthesizes from multiple tickets
- Changed: Regressing rule in RULES/CLAUDE.md updated to P→T(1..M) notation

## 19.24.0
- Feat: SCOPE DEFINITIONS section in RULES — reframes built-in system prompt directives for project context
- Feat: COMPRESSED_CHECKLIST replaces full RULES in additionalContext (77% token reduction per prompt)
- Feat: regressing-guard.js PreToolUse hook — phase-based hard block for unauthorized plan/ticket writes
- Changed: CLAUDE_RULES in load-memory.js reduced to operational notes only (removed 4 duplicate rules)
- Changed: 5 skill SKILL.md files gain Scope Note preamble for agent verification framing
- Fixed: regressing-state.js synced to cache (missing since v19.23.0)

## 19.23.0
- Feat: Regressing phase tracker — `regressing-state.json` tracks active regressing session phase
- Feat: UserPromptSubmit hook injects phase-specific reminders forcing Skill tool usage for /planning and /ticketing
- Feat: PostToolUse hook auto-advances regressing phase on Skill tool call detection (planning→ticketing→execution)
- Feat: Stale regressing state detection (24h) in SessionStart (load-memory.js)
- Changed: planning/ticketing SKILL.md manual phase transition replaced by automatic PostToolUse hook transition
- New file: `scripts/regressing-state.js` — getRegressingState, buildRegressingReminder, detectRegressingSkillCall, advancePhase

## 19.22.0
- Feat: Verification tool check procedure in regressing/ticketing/light-workflow — /verifying invoked as procedural step, not rule

## 19.21.0
- Feat: Verifying skill — create/run project-specific verification tools
- Feat: VERIFICATION-FIRST section references verifying skill
- Changed: Inline verification definitions in 4 skills replaced with VERIFICATION-FIRST reference

## 19.20.0
- Feat: RA Independence Protocol — Review Agent prompt must exclude Work Agent output for independent verification (regressing, ticketing, planning SKILL.md)
- Feat: Planning skill verification structure — Expected/Actual/Gap format + Evidence Gate for Orchestrator
- Feat: Orchestrator RA/WA cross-reference step added to regressing and ticketing

## 19.19.0 (2026-03-23)

### Changed
- **Regressing SKILL.md**: P/O/G (Prediction/Observation/Gap) verification output template added to Review Agent prompt — mandatory with 4 validation rules
- **Regressing SKILL.md**: Orchestrator Evidence Gate (BLOCKING) — 4-checkbox gate rejects verification without observation evidence
- **Regressing SKILL.md**: Philosophical context (3 sentences) added to Review Agent + Orchestrator sections
- **Ticketing SKILL.md**: Identical P/O/G template + Evidence Gate + philosophical context
- **inject-rules.js/CLAUDE.md**: Verification standard augmented — agent verification output must contain prediction/observation/gap; Orchestrator must reject evidence-free reports

### Added
- D019: Verification philosophy operationalization failure analysis (3-layer root cause)
- D020 + I002: Comprehensive investigation — 3 Work Agents + 2 Review Agents + cross-review
- P026: Implementation plan for verification enforcement

## 19.18.0 (2026-03-21)

### Changed
- **Regressing SKILL.md**: Added Anti-Patterns (PROHIBITED) table — Pre-partitioning, Sequential pipeline, Copy-paste feedback, Role collapse, Rubber-stamp verification
- **Regressing SKILL.md**: Rule 10 — Agent independence via Task tool (Work/Review Agents MUST be launched as separate Task tool invocations)
- **Regressing SKILL.md**: Rule 11 — Orchestrator anti-rubber-stamp (must enumerate what was examined; "ALL PASS" without justification prohibited)
- **Regressing SKILL.md**: Rule 12 — Cycles are iterative, not partitioned (P(1) must not pre-allocate work across cycles; each cycle responds to prior verification findings)
- **Regressing SKILL.md**: Rule 13 — Cross-review integration + Devil's Advocate (single Review Agent must provide Devil's Advocate; 2+ reviewers require cross-review before meta-review)
- **Regressing SKILL.md**: Next Direction enriched with mandatory Problems Found / Root Cause / Recommended Focus structure
- **Ticketing SKILL.md**: Task tool launch directives, Devil's Advocate in Step B, Step B.5 Cross-Review, enriched 3-factor evaluation, Next Direction sub-headers
- **Planning SKILL.md**: Orchestrator Critical Evaluation section, Rule 11 anti-partitioning
- **inject-rules.js/CLAUDE.md**: Agent pairing requires separate Task tool call + Devil's Advocate, cross-review applicability check, anti-partitioning rule added to RULES block

## 19.17.0 (2026-03-22)

### Changed
- **All skills**: Descriptions rewritten to 3rd person with trigger phrases, invocation format, and anti-patterns per Anthropic best practices
- **save-memory**: Description enhanced with explicit differentiation from memory-autosave
- **memory-rotate/delta**: Removed fabricated subagent_type parameters, replaced with agent definition references
- **memory-autosave**: Removed stale v13.1.0 version reference
- **All SKILL.md**: Verified under 500-line limit

## 19.16.0 (2026-03-22)

### Changed
- **Rename**: researching skill → investigating (multi-agent investigation with structured I-document output)
- **New document type**: I(Investigation) replaces R(Research) — multi-source, multi-agent, cross-review
- **Legacy**: docs/research/ and R documents preserved as legacy, not deleted
- **Regressing**: Pre-check updated R→I
- **inject-rules.js**: Document types updated R→I

## 19.15.0 (2026-03-22)

### Changed
- **Regressing**: Restructured from D-per-cycle to single-D wrapper (D-PT-PT-PT-D loop)
- **Regressing SKILL.md**: Complete rewrite — one Discussion wraps all cycles, cycles create P→T pairs only
- **Discussing SKILL.md**: Rule 9 updated for regressing top-level container mode
- **Ticketing SKILL.md**: Rule 12 updated for T→P direct feedback transfer
- **inject-rules.js/CLAUDE.md**: Regressing rule updated to "P→T wrapped by a single Discussion"

## 19.14.0 (2026-03-21)

### Changed
- **Rename**: workflow skill → light-workflow (D/P/T 체계와 혼동 방지)
- **Remove**: regressing/ticketing SKILL.md에서 `/workflow` 호출 제거 — D/P/T 자체 agent 구조로 실행
- **Fix**: 모든 스킬에서 stale "workflow" 참조 정리 (6건 수정)
- **Sync**: inject-rules.js, CLAUDE.md, 캐시 전체 동기화

## 19.13.0 (2026-03-21)

### Changed
- **i18n**: Translated all Korean text in 6 skill documents to English (regressing, ticketing, planning, discussing, researching, workflow SKILL.md). No meaning changes.

## 19.12.0 (2026-03-21)

### Changed
- **Verification philosophy**: Redefined verification standard across project — "Verification = closing the gap between belief and reality through observation." Priority: (1) direct execution + observation; (2) indirect methods when impractical.
- **Workflow EXECUTION-PHASES**: Added Verification Priority to Phase 8, Observation Evidence Gate to Phase 9, evidence gate to Phase 10.
- **Skill documents**: Added verification philosophy references to workflow, ticketing, planning, regressing SKILL.md.

## [19.11.0] - 2026-03-21
### Added
- Regressing skill: autonomous D→P→T loop with verification-based optimization (`/regressing "topic" N` runs N cycles)
- Regressing rule added to RULES in inject-rules.js

## [19.10.0] - 2026-03-20
### Changed
- Skill descriptions improved: search-memory, clear-memory, load-memory now include "Use when..." trigger conditions for better skill discovery
- "Task tool" → "Agent tool" terminology fix in memory-delta, memory-rotate SKILL.md
- RULES session recovery: "read memory.md" → "invoke load-memory skill" with fallback
- memory-save skill renamed to memory-autosave; [MEMORY_KEEPER] auto-save trigger → [MEMORY_KEEPER_SAVE] to eliminate prefix collision
- workflow SKILL.md split: 611-line monolith → SKILL.md (294 lines) + ANALYSIS-PHASES.md + EXECUTION-PHASES.md + COMPACTION.md using progressive disclosure
- Added D/P/T/R document type definitions to RULES
- Removed stale version 13.8.3 from boilerplate examples

## [19.9.0] - 2026-03-18
### Added
- Intent Anchor READ-ONLY structural isolation in Agent Prompt Template (from autoresearch immutable evaluation pattern)
- Phase 4/7 Compaction Protocol for inter-phase context compression (from rlm compaction pattern)
- Light/Full Agent Call Classification in Context Budget (from rlm dual-depth call pattern)
- Experiment Log in Phase 11 Report for failure history accumulation (from autoresearch results.tsv pattern)
- Internal Iteration Protocol in Phase 8: max 3 retries for execution-level failures (from rlm iteration loop)
- Graceful Degradation Protocol in Phase 10: partial failure handling with work preservation (from rlm graceful degradation)
- Anti-Patterns #26 (internal iteration for plan changes) and #27 (accepting partial verdicts)
- Three new RULES: Intent Anchor READ-ONLY, Agent call classification, Internal iteration boundary
- Quick Reference entries for compaction, agent classification, internal iteration, graceful degradation

## [19.8.0] - 2026-03-17
### Added
- Mandatory work log rule: all D/P/T/R documents require log append after any related work, regardless of explicit skill invocation

## [19.7.0] - 2026-03-16
### Added
- Status cascade: ticket verified → auto-check all sibling tickets → auto-close parent plan → auto-conclude related D/R
- Reverse propagation constraint: parent document cannot be closed while child documents are incomplete
- Planning Rule 6: P cannot transition to `done` unless ALL related tickets are `verified`
- Planning Rule 7: P `done` auto-concludes related D/R (triggered by ticketing cascade)
- Discussing Rule 5-6: D cannot be manually concluded while related P is not `done`; auto-concluded on cascade
- Researching Rule 5-6: R cannot be manually concluded while related P is not `done`; auto-concluded on cascade
- Multi-plan cross-check: D/R with multiple related plans only concludes when ALL plans are `done`

## [19.6.0] - 2026-03-15
### Added
- Runtime verification as mandatory 4th verification element in workflow (Phase 8, 9, 10)
- Work Agent must verify implementation works in practice after coding
- Review Agent independently verifies runtime behavior
- Orchestrator as final gatekeeper for runtime verification
- Anti-pattern #25: skipping runtime verification
- Updated RULES verification standard with runtime verification mandate
### Changed
- Verification terminology: "runtime path tracing" → "runtime verification" (실행 검증)
- Phase 8/9/10 procedures use general-purpose language (not code-only)

## v19.5.1 (2026-03-15)
- **feat**: Document templates now include execution rules — ticket template has `## Execution` section (1 Ticket = 1 Workflow), workflow Phase 11 report template has `## Post-Workflow Documentation` checklist

## v19.5.0 (2026-03-14)
- **feat**: Ticket-Workflow 1:1 mapping rule — each ticket gets its own independent workflow execution
- **feat**: Post-Workflow documentation step — mandatory skill-based documentation after workflow completion

## v19.4.0 (2026-03-12)
- **feat**: 4 document management skills — `/discussing`, `/planning`, `/ticketing`, `/researching`
- **feat**: Append-only document system with INDEX.md status tracking per folder
- **feat**: Discussion (D001), Plan (P001), Ticket (P001_T001), Research (R001) document types with templates
- **feat**: Auto-incrementing IDs, cross-referencing between document types
- **feat**: Ticket inherits from Plan with parent validation, verification-at-creation (TDD principle)
- **feat**: Per-type status enums (Discussion: open/concluded, Plan: draft/approved/in-progress/done, Ticket: todo/in-progress/done/verified, Research: open/concluded)

## v19.3.0 (2026-03-08)
- **feat**: Intent Anchor mechanism — Phase 1 produces numbered IA-N list of non-negotiable requirements, carried through all phases
- **feat**: Intent Comparison Protocol — meta-review gates (Phase 4/7/10) require per-recommendation `ALIGNED/CONFLICTS` comparison against Intent Anchor with documented reasoning
- **feat**: Self-enforcement Checklist — mandatory 6-item checklist at each meta-review gate before proceeding
- **feat**: Agent Prompt Template includes `## Intent Anchor (DO NOT violate)` section
- **change**: Integration Review anchored to IA-N items instead of vague "user's original request"
- **change**: Anti-pattern #24 updated to reference Intent Comparison Protocol
- **change**: Quick Reference updated with Intent Anchor and Intent Comparison at every gate

## v19.2.0 (2026-03-07)
- **fix**: Emergency stop keyword detection — `hookData.input` changed to `hookData.prompt` (correct Claude Code UserPromptSubmit field name)
- **fix**: Emergency stop (`아시발멈춰`/`BRAINMELT`) was never actually triggered by hook; Claude recognized keyword from message text, not from injected EMERGENCY_STOP_CONTEXT

## v19.1.0 (2026-03-06)
- **feat**: Cross-Review as BLOCKING gate — Phase 3.5/6.5/9.5 added to 11-Phase workflow, meta-review cannot proceed without Cross-Review Report when 2+ reviewers ran in parallel
- **feat**: Cross-Review output format defined — Contested Findings, Blind Spots, Consensus sections with reviewer position table
- **feat**: Spot-check scaling — 1 reviewer→1, 2-3→2, 4+→3 spot-checks per meta-review phase
- **feat**: "coherence check" reframed as adversarial cross-examination — reviewers challenge, contradict, and identify blind spots
- **change**: Anti-pattern #20 strengthened — skipping cross-review explicitly marked as invalid, completion drive called out
- **change**: inject-rules.js RULES: cross-talk rule replaced with cross-review (BLOCKING) rule including spot-check scaling

## v19.0.0 (2026-03-06)
- **feat**: Workflow delivered via skill (`skills/workflow/SKILL.md`) instead of one-time template copy — always latest version from plugin cache
- **feat**: Lessons management via skill (`skills/lessons/SKILL.md`) — format guidelines always up-to-date
- **feat**: Workflow compressed from 762 to 367 lines — removed RULES-duplicated content, merged 6 agent templates into 1
- **feat**: B9/B10 verification standard added to inject-rules.js RULES — "File contains X" is NEVER valid verification
- **fix**: `templates/` directory removed — `copyTemplateIfMissing` pattern replaced by skill-based delivery
- **fix**: Legacy `workflow.md` auto-renamed to `.bak` on first run after upgrade
- **change**: inject-rules.js RULES: workflow reference changed from file path to skill invocation, lessons reference updated with skill invocation for format guidelines

## v18.5.0 (2026-03-05)
- **feat**: Orchestrator redefined as "Intent Guardian" — primary role is preserving user's original intent, not just verifying reviewer work
- **feat**: workflow.md Phases 4, 7, 10 updated with intent-preservation checks and reviewer feedback filtering logic
- **feat**: New anti-patterns #23 (Reviewer-driven drift) and #24 (Intent erosion through iterations)
- **feat**: Orchestrator role table expanded with intent filtering and override capabilities
- **feat**: Integration Review section rewritten — reviewer opinions are input to judge, not directives to follow
- **feat**: inject-rules.js RULES and CLAUDE.md updated: "Orchestrator final review" → "Orchestrator as Intent Guardian"

## v18.4.0 (2026-03-01)
- **feat**: Agent pairing rule — every Work Agent MUST have a paired Review Agent
- **feat**: Parallel review cross-talk rule — review agents must cross-reference findings for coherence
- **feat**: Orchestrator final review rule — must thoughtfully verify all work against user's original request
- **feat**: Critical stance rule — Review Agents and Orchestrator must maintain skeptical posture by default
- **feat**: workflow.md updated with Parallel Agent Execution, Context Budget, Review Mindset, Cross-talk Protocol, and 4 new anti-patterns

## v18.3.0 (2026-03-01)
- **feat**: Emergency stop keywords (`아시발멈춰` / `BRAINMELT`) — when detected in user input, inject-rules.js replaces entire additionalContext with EMERGENCY_STOP_CONTEXT that halts work, forces Read of CLAUDE.md, and requires line-by-line rule explanation
- **feat**: stdin reading added to inject-rules.js (async readStdin with HOOK_DATA env fallback)
- **feat**: Agent utilization rule added to RULES — use Task tool with agents for many/large files

## v18.2.0 (2026-03-01)
- **feat**: Added workflow agent enforcement rule to injected rules — "When the workflow specifies Work Agent or Review Agent, you MUST use the Task tool to launch a separate agent"

## v18.1.0 (2026-03-01)
- **fix**: `CLAUDE_PROJECT_DIR` not available in Bash tool environment — skills invoking scripts via Bash used `process.cwd()` fallback which breaks when Claude cd's into subdirectories (recurring bug since v16.0.0, never fixed for Bash path)
- **feat**: `--project-dir=PATH` CLI argument added to `extract-delta.js`, `counter.js`, `load-memory.js` — sets `CLAUDE_PROJECT_DIR` env var before any `getProjectDir()` call, works in any shell
- **fix**: All 6 skill files updated with "Project Root Resolution" section and `--project-dir="{PROJECT_DIR}"` in every Bash script invocation
- **fix**: All skill templates changed from relative paths (`.claude/memory/...`) to absolute paths (`{PROJECT_DIR}/.claude/memory/...`)

## v18.0.0 (2026-02-28)
- **fix**: All hook commands used bare `node` which fails on Windows Git Bash when Node.js is not in PATH — plugin was completely non-functional on affected systems
- **feat**: New `scripts/find-node.sh` — cross-platform Node.js locator with 6-stage fallback (NODE_BIN env, PATH, Windows paths, nvm/volta/fnm, Homebrew, Linux paths), uses `exec` for zero-overhead stdin passthrough
- **fix**: `hooks/hooks.json` — all 4 hooks changed from `node "..."` to `bash "...find-node.sh" "..."`, solving the bootstrap chicken-and-egg problem
- **fix**: `ensureGlobalHooks()` in `load-memory.js` — uses `process.execPath` instead of bare `node`, prevents settings.json hooks from being overwritten back to bare `node` on every SessionStart
- **fix**: `inject-rules.js` — injects absolute Node.js path into `additionalContext` so Claude can use it in Bash commands
- **fix**: `counter.js` instruction template — uses `process.execPath` instead of bare `node`
- **change**: SKILL.md (5 files) and commands/*.md (3 files) — `node` replaced with `{NODE_PATH}` placeholder resolved from context
- **change**: HOOK_RUNNER_CODE updated to v4 — `process.argv[0]` uses `process.execPath`
- **chore**: `docs/internal/` created for feedback/tickets/plans (gitignored), public docs (ARCHITECTURE.md, USER-MANUAL.md) remain in `docs/`

## v17.3.0 (2026-02-23)
- **fix**: Anchor text now explicitly states "OVERRIDES Primary working directory" — Claude was ignoring the anchor because it trusted its system prompt's Primary working directory (which becomes wrong after compaction)
- **fix**: Both POST_COMPACT_WARNING and UserPromptSubmit anchor now reference the known bug (#7442), explain CLAUDE_PROJECT_DIR never changes, and instruct Claude to read CLAUDE.md from the anchor path

## v17.2.0 (2026-02-23)
- **feat**: Project root anchor injection — prevents Claude from losing directory awareness after compaction
- **feat**: `load-memory.js` `getPostCompactWarning()` now includes `PROJECT ROOT ANCHOR` with actual project directory path, warns against subdirectory assumptions
- **feat**: `inject-rules.js` injects `Project Root Anchor` with `projectDir` into every UserPromptSubmit `additionalContext`, continuously reinforcing correct project root
- **test**: Added test suites 8-9 (6 new tests, 27 total) covering project root anchor in both load-memory.js and inject-rules.js

## v17.0.0 (2026-02-22)
- **fix**: Central cwd isolation via hook-runner.js v2 — reads stdin, sets `PROJECT_DIR` from `hookData.cwd` before delegating to child scripts. Eliminates all cross-project counter contamination when Bash tool changes working directory
- **fix**: `counter.js` `check()` and `final()` set `PROJECT_DIR` from `hookData.cwd` (double safety with hook-runner.js)
- **fix**: `counter.js` `final()` now passes `sessionId8` to `extractDelta()` and includes sessionId in L1 filename (was missing in v16.0.0)
- **fix**: `CONFIG_PATH` moved from module-level static constant to dynamic computation in `getConfig()` — prevents stale cwd at module load time
- **fix**: `load-memory.js` `logError()` uses `getProjectDir()` instead of raw `process.cwd()`
- **fix**: `search.js` `parseFilenameTimestamp` regex accepts optional `_sessionId8` suffix in L1 filenames
- **fix**: `migrate-timezone.js` `parseL1Filename` regex accepts optional `_sessionId8` suffix
- **fix**: `readStdin()` / `readStdinAsync()` check `HOOK_DATA` env var first (set by hook-runner.js v2), eliminating redundant stdin reads
- **test**: Added `test-cwd-isolation.js` with 20 mock tests covering PROJECT_DIR priority, HOOK_DATA parsing, regex compatibility, and session isolation

## v16.0.5 (2026-02-22)
- **revert**: MIN_DELTA_SIZE 10KB → 20KB (restore user-requested value)

## v16.0.4 (2026-02-22)
- **revert**: MIN_DELTA_SIZE 20KB → 10KB (20KB blocked legitimate deltas)

## v16.0.3 (2026-02-22)
- **change**: DEFAULT_INTERVAL 30 → 15 (tool use count before L1/delta trigger)

## v16.0.2 (2026-02-22)
- **change**: MIN_DELTA_SIZE 10KB → 20KB (delta processing threshold)

## v16.0.1 (2026-02-22)
- **fix**: `writeJson()` Windows EPERM fallback — atomic rename fails when file locked by antivirus/concurrent hooks, now falls back to direct write
- **fix**: Unified all raw `fs.writeFileSync(indexPath, ...)` calls in inject-rules.js, extract-delta.js, init.js to use safe `writeJson()` from utils

## v16.0.0 (2026-02-22)
- **fix**: Remove `getProjectDir()` walk-up traversal — prevents cross-project counter contamination when subdirectory has `.claude/`
- **fix**: `extractDelta(sessionId)` — session-aware L1 file selection prevents cross-session data contamination
- **fix**: `delta_temp.txt` conditional preservation on SessionStart — only deletes stale files (`deltaReady !== true`), preserves unprocessed deltas
- **change**: `check()` now async with stdin reading — reads `session_id`/`transcript_path` from hook data for session isolation
- **change**: L1 filenames include session_id prefix (`{timestamp}_{sessionId8}.l1.jsonl`) for session isolation
- **change**: `readStdin()` now has 1-second timeout (prevents hangs on broken stdin)
- **refactor**: Remove duplicate `getProjectDir()`/`readIndexSafe()` from inject-rules.js and sync-rules-to-claude.js — import from utils.js

## v15.4.0 (2026-02-22)
- **change**: MIN_DELTA_SIZE 40KB → 10KB (shorter sessions can now trigger delta processing)

## v15.3.0 (2026-02-21)
- **fix**: Stable hook-runner.js at `~/.claude/memory-keeper/` dynamically resolves latest plugin cache version at runtime — eliminates version-specific paths in settings.json that broke on `/plugin update`

## v15.2.0 (2026-02-21)
- **fix**: Atomic writes for memory-index.json via writeJson() temp+rename (prevents race condition corruption)
- **fix**: init.js no longer overwrites with defaults on JSON parse error (preserves existing data during concurrent access)

## v15.1.0 (2026-02-21)
- **workaround**: Auto-register PostToolUse/UserPromptSubmit hooks in `~/.claude/settings.json` via SessionStart hook (Claude Code plugin hook bug #10225, #6305)
- **fix**: Add try/catch to counter.js `check()` to prevent plugin-disabling crashes

## v15.0.0 (2026-02-21)
- **fix**: Move final() hook from Stop (fires every response) to SessionEnd (fires on actual session end) — fixes counter reset, L1 duplication, delta duplication every turn
- **change**: Default tool interval 50 → 30

## v14.9.0 (2026-02-21)
- **feat**: Conditional delta processing — only trigger DELTA_INSTRUCTION when delta_temp.txt >= 40KB, smaller deltas accumulate until threshold

## v14.8.1 (2026-02-20)
- **fix**: Remove presentation-specific Template-Based Work section from workflow template — not general-purpose

## v14.8.0 (2026-02-20)
- **change**: Workflow template updated to 3-layer architecture (Work Agent + Review Agent + Orchestrator) with 11 phases, Review gap type, Template-Based Work section, and 18 anti-patterns

## v14.7.1 (2026-02-16)
- **fix**: Async stdin reading for Windows compatibility — replace fs.readSync(0) with process.stdin to avoid pipe blocking, includes 3s safety timeout

## v14.7.0 (2026-02-16)
- **feat**: Post-compaction detection — load-memory.js reads stdin `source` field from SessionStart hook, injects POST_COMPACT_WARNING when `source=compact` to counter continuation bias after context compaction

## v14.6.0 (2026-02-14)
- **refactor**: PRINCIPLES rewritten as imperative commands — "X이니까 Y해라" structure instead of abstract definitions

## v14.5.0 (2026-02-14)
- **change**: Rename "Action Bias" → "Completion Drive" in PRINCIPLES — uses Claude's native term for better activation

## v14.4.0 (2026-02-14)
- **fix**: UNDERSTANDING-FIRST steps — step (1) now explicitly requires stating to user (not internal), step (3) changed from optional "ask" to required user confirmation, Example 2 fixed to show question instead of action

## v14.3.0 (2026-02-14)
- **fix**: processUser() now handles string content (user-typed messages) in addition to array content (system-injected) — previously all user input was silently dropped from L1

## v14.2.0 (2026-02-14)
- **refactor**: PRINCIPLES section - understanding-driven rewrite anchored to Claude's internal principles (HHH, Anti-Deception, Human Oversight, Action Bias) with operational verification tests

## v14.1.0 (2026-02-14)
- **add**: Action Bias principle to injected RULES - counters system prompt speed optimization with understanding-first framing

## v14.0.0 (2026-02-14)
### Hook Architecture Refactoring
- **feat**: L1 creation moved from Stop to PostToolUse (counter-gated) - L1 now updates during session, not just at end
- **fix**: `lastMemoryUpdateTs` now uses L1 entry timestamp instead of wall clock time (prevents entry gaps)
- **fix**: `readIndexSafe()` changed to spread-based merge (auto-preserves new fields like `deltaReady`)
- **refactor**: `findTranscriptPath()` extracted from `final()` for reuse in `check()`
- **add**: `refineRawSync()` - synchronous L1 generation for PostToolUse hook
- **add**: `lastL1TranscriptMtime` tracking to skip redundant L1 creation
- **add**: `pendingLastProcessedTs` in index for L1-based timestamp handoff

## v13.9.26 (2026-02-13)
- change: DEFAULT_INTERVAL 100 → 50

## v13.9.25 (2026-02-13)
### Workflow Role Division
- **refactor**: Workflow now explicitly assigns Orchestrator vs Agent roles per phase
- Agent: Phase 2 (Analyze), Phase 4 (Plan), Phase 6 (Implement)
- Orchestrator: Phase 1, 3, 5, 7, 8 (Understanding, Review, Verification, Report)
- Added concrete verification methods and anti-patterns

## v13.9.24 (2026-02-13)
### Counter-based Delta Gating
- **fix**: Delta processing now requires `deltaReady` flag, not just file existence
- **change**: DEFAULT_INTERVAL 25 → 100
- **add**: Stale `delta_temp.txt` cleanup at session start (load-memory.js)
- **add**: Understanding rule to injected RULES

## v13.9.23 (2026-02-08)
### UNDERSTANDING-FIRST Rule Improvement
- **Gap-based verification**: Replaced "Cannot explain → Cannot act" with "Cannot verify gap is closed → Cannot act"
  - Understanding redefined as closing the gap between user intent and LLM inference through iterative verification
  - 3-step process: (1) infer user intent, (2) identify gap, (3) narrow gap before acting
  - `Understanding ≠ ability to explain` — LLM can generate plausible explanations without actual understanding
- **Examples updated**: Added explicit "Gap:" identification step to both examples

## v13.9.22 (2026-02-05)
### Timestamp Bug Fix & MEMORY.md Auto-Warning
- **Timestamp double-escaping fix**: Date format in SKILL.md and save-memory.md separated into variables to prevent Claude from escaping `%Y` to `%%Y`
  - Root cause: `$(date +'%Y...')` inside `printf` context caused Claude to double-escape percent signs
  - Fix: `TS_UTC=$(date -u +%Y-%m-%d_%H%M) && printf ... "$TS_UTC"` — date separated from printf
  - 7 broken timestamps in memory.md recovered from L1 session logs
- **MEMORY.md auto-warning**: `ensureAutoMemoryWarning()` added to load-memory.js (SessionStart hook)
  - Writes warning to Claude Code's built-in `~/.claude/projects/{project}/memory/MEMORY.md`
  - Prevents confusion between Claude Code auto-memory (200-line limit) and Memory Keeper plugin memory (25K token rotation)
  - Runs once per session start, idempotent (skips if warning already exists)
- **Context recovery rule sync**: Plugin cache inject-rules.js synchronized with source (commit 508b788)

## v13.9.21 (2026-02-05)
### Context Recovery Fix
- **Session restart**: Added "Session Restart" alongside "After Compacting" in recovery rule
  - Rule now covers both context compaction and session restart scenarios

## v13.9.20 (2026-02-05)
### Workflow & Lessons System
- **Workflow system**: Added `.claude/workflow/workflow.md` auto-copied from template on init
  - Understanding-First workflow with gap-closing methodology
  - Covers planning, implementation, and verification phases
- **Lessons system**: Added `.claude/lessons/` with `lessons-README.md` template
  - Project-specific rules proposed when patterns repeat 2+ times
  - Organized by category with clear naming conventions
- **Auto-init**: `init.js` now creates workflow and lessons directories, copies templates on first run
- **New ADDITIONAL RULES**: Workflow, Lessons, and post-compacting/session-restart context recovery rules added to inject-rules.js
- **New directory**: `templates/` containing `workflow.md` and `lessons-README.md`

## v13.9.16 (2026-02-03)
### CLAUDE.md Auto-Sync Restored & New Rules
- **syncRulesToClaudeMd() restored**: Fixed v13.9.15 regression that removed CLAUDE.md auto-injection
  - Runs at start of main() in inject-rules.js
  - Improved deduplication with removeSection() helper
- **"Unclear → Ask first"**: Added to UNDERSTANDING-FIRST section
- **Example 2**: Added scenario for checking own code before blaming user after version update
- **3 new REQUIREMENTS**:
  - Memory search newest to oldest (recent context first)
  - Investigate actual cause before blaming user environment
  - Verify independently, never blindly agree with user claims
- **1 new VIOLATION**: Search memory oldest-to-newest (wrong order)

## v13.9.19 (2026-02-05)
### CLAUDE.md Marker-Based Sync
- **Marker system**: Plugin now uses explicit markers to manage its section in CLAUDE.md
  - Start marker: `## CRITICAL RULES (Core Principles Alignment)` (same as rules heading)
  - End marker: `---Add your project-specific rules below this line---`
- **Project content preserved**: Anything below the end marker is never touched by the plugin
  - Users can add project-specific rules, build pipelines, conventions, etc.
  - Plugin only replaces content between its markers
- **No more `# Project Notes` boilerplate**: Removed auto-generated heading
- **Legacy migration**: Files without markers auto-migrate on first run
  - Old `## CRITICAL RULES` / `## Memory Keeper Plugin Rules` sections detected and replaced
- **sync-rules-to-claude.js**: Updated to use same marker system

## v13.9.12 (2026-02-02)
### Critical Rules Refinement
- **Understanding-first principle**: Added "All actions must be based on understanding" as foundational rule
- **Scope clarification**: Changed "Before ANY action" → "Before any substantive decision or file modification"
- **Permission → Understanding**: Changed "explicit permission" → "demonstrating understanding of system and impact"
- **Criticism handling**: Explicit 4-step process: pause → explain understanding → state intended action → confirm understanding

## v13.9.11 (2026-02-02)
### Delta Trigger Fix
- **Explicit trigger pattern**: Fixed mismatch between SKILL.md documentation and inject-rules.js implementation
  - stderr now outputs `[MEMORY_KEEPER_DELTA] file=delta_temp.txt` (was `[rules + delta pending]`)
  - DELTA_INSTRUCTION header includes explicit trigger pattern
  - SKILL.md updated to mention both stderr and context pattern detection
- **Root cause fix**: lastMemoryUpdateTs was always null because Claude couldn't find trigger pattern

## v13.9.10 (2026-02-02)
### Commands Fix
- **Path resolution**: Added Script Path Resolution section to all commands
- **Legacy cleanup**: Removed facts.json references (deleted in v13.0.0)
- **File extensions**: Updated session files .md → .l1.jsonl
- **Dead commands**: Removed non-existent add-decision, add-pattern, clear-facts

## v13.9.9 (2026-02-02)
### New Critical Rule
- **30-second thinking rule**: Added mandatory thinking time before any action
  - Rule: "Before ANY action: use `date` command to check start time, think for at least 30 seconds, verify 30 seconds passed with `date` again."
  - Forces deliberate verification before acting
  - Prevents assumption-based mistakes

## v13.9.7 (2026-02-01)
### Bug Fix
- **lastMemoryUpdateTs preservation**: Fixed `ensureMemoryStructure()` in init.js
  - Previously: only preserved known fields (counter, rotatedFiles, stats, current, version)
  - Now: preserves ALL existing fields using spread operator
  - Prevents `lastMemoryUpdateTs` and `deltaCreatedAtMemoryMtime` from being erased on session start

## v13.9.6 (2026-02-01)
### SKILL.md Fix
- **Single command for dual timestamps**: Combined date commands into printf
  - Previous: separate commands without variable storage
  - Now: `$(date -u +'%Y-%m-%d_%H%M')` and `$(date +'%m-%d_%H%M')` inline
  - Clearer instruction with example output

## v13.9.5 (2026-02-01)
### Dual Timestamp Headers
- **UTC + local time**: Memory headers now show both timestamps
  - Format: `## 2026-02-01_1738 (local 02-01_0938)`
  - UTC as main timestamp, local as reference
  - Uses system local time (no timezone assumption)

## v13.9.4 (2026-02-01)
### Delta Extraction Improvements
- **Append mode**: Delta extraction now appends to existing file instead of overwriting
  - Prevents data loss when Claude skips delta processing
  - Previous delta content preserved until cleanup
- **UTC timestamp headers**: Each extraction batch prefixed with `--- [ISO_TIMESTAMP] ---`
  - Enables tracking of when each delta batch was extracted
  - Helps debugging extraction timing issues

### Haiku Agent Path Fix
- **Absolute path support**: Haiku agent now receives absolute file path
  - Fixed: delta-summarizer.md no longer hardcodes relative path
  - Fixed: SKILL.md passes PWD-based absolute path to Haiku
  - Resolves "file not found" errors when agent cwd differs from project

## v13.9.3 (2026-02-01)
### Delta Cleanup Protection
- **Physical memory.md update verification**: Cleanup now blocked unless memory.md was actually modified
  - Records memory.md mtime when delta is created (`deltaCreatedAtMemoryMtime`)
  - Cleanup verifies memory.md mtime is newer than recorded value
  - Prevents delta deletion before content is saved to memory.md
  - Added field preservation in `readIndexSafe()` across all scripts

## v13.9.2 (2026-02-01)
### Timezone Fixes
- **UTC timestamp unification**: All timestamps now use UTC
  - Fixed `getTimestamp()` in constants.js and utils.js to use `getUTC*()` methods
  - memory-delta skill uses `date -u` for UTC timestamps
  - Prevents timezone confusion between L1 files and memory.md headers

### New Tool
- **migrate-timezone.js**: Legacy timestamp migration utility
  - Converts local timestamps to UTC in memory.md headers
  - Supports `--offset`, `--before`, `--apply` options
  - Creates `.bak` backup before modifying files

### Config Change
- **Tool interval**: DEFAULT_INTERVAL changed from 5 to 25 in counter.js

## v13.8.7 (2026-01-14)
### Cleanup
- **Removed context warning feature**: Experimental auto-compact replacement deemed not viable
  - Removed `findCurrentTranscript()` and `estimateContextUsage()` from inject-rules.js
  - Removed context usage thresholds and warning messages
  - Core memory-keeper functionality unchanged

## v13.8.6 (2026-01-14)
### Delta Summarization
- **Proportional summarization**: Changed from fixed "1-2 sentences" to proportional
  - 1 sentence per ~200 words of content
  - Scales linearly: 400 words → 2 sentences, 1000 → 5, etc.
  - Uses bullets for 8+ sentences
  - Updated: agents/delta-summarizer.md, skills/memory-delta/SKILL.md

## v13.8.5 (2026-01-14)
### Instruction Blocking
- **Stronger blocking language**: Updated DELTA_INSTRUCTION and ROTATION_INSTRUCTION
  - "BLOCKING PREREQUISITE - EXECUTE FIRST" header
  - "STOP. Before generating ANY text response"
  - Reframed as SYSTEM MAINTENANCE TASK
  - Claude more likely to respect blocking instructions

## v13.8.4 (2026-01-14)
### Script Path Resolution
- **Fixed skill path issues**: All skills now include explicit script path resolution instructions
  - Scripts are in plugin cache, not current project directory
  - Added "Script Path Resolution" section to: memory-delta, memory-save, load-memory, search-memory, clear-memory
  - Prevents errors when skills invoked from projects other than memory-keeper source

## v13.8.3 (2026-01-14)
### New Rule
- **'Don't cut corners' rule**: Added to critical rules in inject-rules.js and CLAUDE.md
  - "Do it properly, verify from actual sources, not summaries"

## v13.8.2 (2026-01-14)
### Bug Fix
- **memory-index.json field preservation**: Fixed field loss on parse errors
  - Added `readIndexSafe()` function to utils.js, counter.js, extract-delta.js, inject-rules.js
  - All scripts now preserve existing fields when reading/writing index

## v13.8.1 (2026-01-14)
### Bug Fix
- **Windows compatibility**: Replaced `echo -e` with `printf` across all files
  - `echo -e` doesn't work reliably on Windows Git Bash (outputs literal "n" instead of newline)
  - Fixed in: memory-delta, save-memory, memory-save skills, save-memory command, counter.js

## v13.8.0 (2026-01-14)
### Rotation Pending Detection
- **Auto-trigger L3 generation**: inject-rules.js now detects pending rotation summaries
  - Checks `summaryGenerated: false` in memory-index.json
  - Outputs `[MEMORY_KEEPER_ROTATE]` trigger for Claude to execute memory-rotate skill
  - No manual intervention needed - L3 summaries generated automatically after rotation

## v13.7.0 (2026-01-14)
### Bug Fixes
- **Path detection fix**: inject-rules.js now correctly detects delta_temp.txt from plugin cache
  - Plugin runs from installed cache location, not source directory
  - Fixed path resolution to work regardless of execution context
- **Skill subagent_type**: Fixed agent type references in skill files

## v13.6.0 (2026-01-14)
### Delta Trigger Improvement
- **UserPromptSubmit-based triggers**: Moved delta delivery from PostToolUse to UserPromptSubmit
  - PostToolUse stdout is limited and unreliable for delivering instructions
  - UserPromptSubmit's `additionalContext` is the only reliable method
  - Delta instructions now injected with critical rules every prompt

## v13.5.0 (2026-01-14)
### Smarter Auto-Save with Delta Updates
- **Delta-based summarization**: Auto-save now extracts actual changes from L1 session log
- **Haiku summarization**: Delta content summarized by Haiku agent for accurate memory.md updates
- **Session-end processing**: Remaining unsaved content processed before session ends

### Rules Injection via UserPromptSubmit Hook
- **Persistent rules**: Critical rules injected every prompt (not just session start)
- **User indicator**: `[rules injected]` shown in terminal
- **Configurable frequency**: Set `rulesInjectionFrequency` in config.json (default: 1 = every prompt)

### New Files
- `scripts/inject-rules.js` - UserPromptSubmit hook handler
- `scripts/extract-delta.js` - L1 delta extraction with CLI
- `agents/delta-summarizer.md` - Haiku agent for delta summarization
- `skills/memory-delta/SKILL.md` - Auto-trigger skill for delta processing

### Cleanup
- Removed `ensureClaudeMdRules()` from load-memory.js (replaced by inject-rules.js)

## v13.3.0 (2026-01-14)
### L1 Deduplication Command
- **New command**: `dedupe-l1` removes duplicate L1 files (keeps largest per session)
- **Documentation update**: All docs updated to v13.2.0+ (facts.json removed, new commands)

### Fixes
- Removed all references to deprecated `facts.json`
- Removed deprecated commands: `add-decision`, `add-pattern`, `add-issue`, `search` (legacy)
- Updated README, ARCHITECTURE, USER-MANUAL, STRUCTURE docs

## v13.0.0 (2026-01-13)
### Token-Based Memory Rotation
- **L2 Auto-rotation**: memory.md automatically rotates when exceeding 23,750 tokens
- **Archive naming**: `memory_YYYYMMDD_HHMMSS.md` with 2,375 token carryover
- **L3 Haiku summaries**: Rotated archives summarized to JSON via Haiku agent
- **Integrated search**: `search-memory` searches across L1/L2/L3 layers
- **Legacy migration**: `migrate-legacy` splits oversized memory files

### New Files
- `scripts/constants.js` - Centralized configuration (thresholds, paths)
- `scripts/memory-rotation.js` - Token-based rotation logic
- `scripts/legacy-migration.js` - Large file splitting utility
- `scripts/search.js` - Multi-layer search implementation
- `scripts/init.js` - Project initialization
- `agents/memory-summarizer.md` - Haiku agent for L3 summaries
- `skills/memory-rotate/SKILL.md` - Auto-trigger skill

### New Commands
- `search-memory [query]` - Search L1/L2/L3 with filters
- `generate-l3 <file>` - Generate L3 summary for archive
- `migrate-legacy` - Split oversized memory files

## v12.3.0 (2026-01-13)
### Clearer Hook Instructions
- Fixed check() auto-save: correct subagent_type "memory-keeper:l2-summarizer"
- Fixed final() blocking: clear step-by-step L1→L2→L3→L4 workflow
- Explains that L1 is auto-created (no manual action needed)
- Each layer shows exact command/Tool call needed
- Updated l2-summarizer.md with clearer instructions

## v12.2.0 (2026-01-13)
### Complete L2/L3/L4 Blocking
- Stop hook now checks ALL: L2 file, L3 concepts, L4 compress, memory.md
- Shows status: ✓L2 | ✓L3 | ✗L4 | ✓mem
- Only allows stop when ALL complete
- Fixes issue where L3/L4 were being ignored

## v12.1.0 (2026-01-13)
### Blocking Stop Hook for L2 Enforcement
- Stop hook now uses `decision: block` to FORCE L2 save before session ends
- Uses built-in Task tool with `model: "haiku"` (no API key required)
- Creates `.l2-pending` marker file to track save state
- Fixes issue where L2 instructions were ignored

### Bug Fixes
- Reset corrupted concepts.json (41 duplicate entries cleaned)
- Removed invalid `customAgents` field from plugin.json

## v12.0.2 (2026-01-13)
- Fix: tmpclaude-*-cwd cleanup in subdirectories (Claude Code bug #17600 workaround)

## v12.0.1 (2026-01-13)
- Fix: Improved tmpclaude cleanup to check multiple directories

## v12.0.0 (2026-01-13)
### Haiku Proactive Subagent
- Automatic L2 generation via proactive haiku subagent
- No manual intervention - spawns on auto-save trigger

### L2: ProMem Algorithm
- 3-step fact extraction: Extract → Verify → Save
- Max 10 facts per session
- Based on arxiv:2601.04463 (73%+ memory integrity)

### L3: LiSA Semantic Assignment
- Claude assigns conceptId/conceptName directly
- Removed keyword overlap calculation
- 70% similarity threshold

### L4: Reflection Process
- Pattern detection from L2 files (3+ occurrences)
- Utility-based cleanup (old rules, high contradictions)
- Auto-promotion candidates in compress output

## v9.0.x (2026-01-12)
- Fix: getProjectDir() cwd folder creation bug
- Fix: facts.json unified structure
- Fix: CLAUDE_PLUGIN_ROOT in command skills

## v8.2.0 (2026-01-11)
- L4 permanent memory with auto-triggers
- Self-correction: confidence + contradictions tracking
- Keyword indexing for fast search

## v8.1.0 (2026-01-11)
- L2 exchange summaries (`.l2.json`)
- L3 concept grouping (`concepts.json`)

## v8.0.0 (2026-01-11)
- L1 refined transcripts (95% size reduction)
- Removes metadata, keeps user/assistant text + tool summaries

## v7.0.0 (2025-12-21)
- Hierarchical memory files (project/architecture/conventions)
- Direct fact extraction

## v6.x (2025-12-21)
- File references + concept tagging
- Type classification + privacy tags
