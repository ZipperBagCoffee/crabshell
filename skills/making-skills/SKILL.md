---
name: making-skills
description: "Write a new skill (SKILL.md) or add the steps that must not be skipped to an existing one, so that an agent that opens it is more likely to do them. Not for installing or finding skills. Korean: 스킬 만들어, 스킬 고쳐, 스킬에 꼭 할 단계 넣어, 스킬을 안 지켜."
---

# Making Skills

An agent that opens a skill still skips steps, or does them in name only. In Crabshell's own trial (one screen job, one dialogue job) a short `## Must Do` list at the top got more of the steps done, and the result did not get better with the list alone. The dialogue result got better when the list came with a step that said what to count in the whole set and what to hold it against. The list and that wording were not tried apart, and other kinds of skill were not tried.

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Copy an existing skill file beside itself when git does not track it (section 4). Then, before writing, list each rule or step you will put in and where it comes from: the user's words, the skill's own section, a file, or a result that was accepted or sent back (sections 1 and 4). Leaves: the copy, and the list in the reply
- M2: Put `## Must Do` before the first section, and read each step against the three questions in section 3: what is counted, measured, run or opened, what it is held against, what it leaves. Rewrite a step that lacks one, and one that asks more than its section does or drops its condition or exception. A file every job needs is named by its path in the first step, to be read to its last line, and the step says where the work starts (section 2). Leaves: the list in the skill file
- M3: Give the finished skill and one real task to a new session or worker on the model that will use it, one that has not seen this conversation. Open what each step left, and count in its session record how much of each file the skill names it was shown (section 5). Leaves: those files or outputs, the counts, and the lines of the skill changed because of them

## 1. What goes in
- Write what an agent would get wrong without the skill. What it does well anyway is left out.
- Each rule comes from the user's words, a decision they confirmed, the project's files, or a result that was accepted or sent back. A standard of your own is marked as yours ("Claude's judgment, not the user's") or left out. Write no ban, number or limit that nobody stated.
- Show a rule with a wrong and a right example rather than a definition.

## 2. The file
- Place: `<project>/.claude/skills/<name>/SKILL.md` for one project, `~/.claude/skills/<name>/SKILL.md` for all of them. Codex reads `<project>/.agents/skills/` and `~/.codex/skills/`. Write it once; where another host needs it too, link that folder to the first one.
- Frontmatter: `name`, and a `description` that says when to open it, in words the user would type (their language too), and what it is not for. The description is all an agent sees before opening it.
- Body: the steps in the order they are done. What decides the result stays in SKILL.md: where the work starts (the exact file or command, and what to do when it is not there), the order, what is fixed, and when it is finished.
- Long lists and lookup tables go to `references/`. A file every job needs is named by its path, one file per tool call, to its last line; the others get a line saying when to open which. In Crabshell's trial (GPT-6.3 Astra, one 3D task, three runs each) three files the skill only offered ("open the one that fits the problem") were read 32 to 79%, and the same files named this way 100%.
- Keep a file within one read. Codex hands the model about 12,000 tokens (48,000 bytes) of one result and cuts the middle out; Antigravity reads 800 lines or 46,080 bytes at a time.
- What is fixed and what is free stand on separate lines. Asked which sentence of one skill read as optional, all four agents that had used it named a loose sentence like the wrong one here.
  - Wrong: "The remaining methods are starting points; adapt them to the job."
  - Right: "Fixed: start from the chosen base head; compare all 16 angles. Free: the tool, and the order of the parts."
- A shorter form of a check (`--quick`) says beside it that it is not the full check, and the step gives the full command.

## 3. The `## Must Do` list
Right after the title and its opening sentences, Crabshell's own skills put the three sentences above under the heading. Then one line per step: `- M1: <what to do> (<section>). Leaves: <what can be opened afterwards>`.
- Choose the steps a hurried agent skips and whose skipping spoils the result, in the order they are done. Keep the list short: Crabshell's own skills use one to five steps (Crabshell's convention, not measured and not the user's).
- Every step answers three questions: what is counted, measured, run or opened? What is it held against (the reference, the source, the value before, the expected output)? What is left that someone else can open? Name a place that exists in every job the skill is opened for: a step that leaves its result on a line of the plan leaves nothing when there is no plan.
- A step that compares takes the whole set on both sides, counts or measures in both what was asked to match, fixes where ours is clearly off in that, and counts again; what the user wanted different stays. Pair by pair, each item looks fine and a habit that runs through all of them is never seen. Name the things to count: what is counted gets fixed, what is not stays.
  - Wrong: "M2: Compare the new lines with the reference lines."
  - Right: "M2: Put all our lines of one scene together and all the reference lines of that scene together, count in both how many open the same way, call the listener, or talk about the speaker's job, rewrite where our share is clearly higher, and count again. Leaves: both counts before and after, and the lines changed"
- The reference's share is where to come near, not a quota for each item; changing only the counted word is not a fix.
- A step says what its section says: the same condition ("when the owner asked to match"), the same exceptions and the same bar, no stronger. Where you mean it to ask more (count instead of look), that is a new rule: change the body too and tell the user (section 4).
- A skill that is only looked up (a syntax or API reference) has no list.

## 4. A skill that already exists
- Read all of it first. When git does not track or ignores the file, copy it beside itself as `SKILL.md.bak` (another name when that one exists) and leave the copy there.
- Take the steps from its own body and name the section each came from. A step the body does not have is a new rule: tell the user which one it is and why it is needed.
- Change a body sentence only where it tells the agent to compare by eye or pair by pair, or where a step you add asks more than it does; keep its conditions and exceptions, and list each changed sentence for the user.
- Leave a skill someone else made and updates (from a marketplace, a plugin or a vendor) as it is: the next update would overwrite the change. Say so.
- Several skills at once: show one table with the skill, its steps, and which steps are new.

## 5. Try it
Run one real task of the kind the skill is for, with the skill installed, in a new session (`claude -p`, `codex exec`) or a new worker. Open what each step left; the agent's own "done" shows nothing.
- Use the model that will do the work: three models read one skill almost whole, a fourth read it in part. Count what was shown in the session record instead of asking. A Codex record keeps text the model never got, so count at most the first and last 24,000 bytes of one result.
- When a list was added to many skills at once, try first the ones whose steps are new or whose body changed, and the ones used most; say which ones nobody tried.
- A step that was skipped or left nothing: find in the record what the agent was shown, what was cut and what the sentences beside the step say, change one of these, and run the same task again. What the agent says about its reasons is a guess until that run. Often the step only lacked what to run or open.
- A step that was done while the result stayed bad: name what was wrong with the result and see whether the step counted or measured that; when it did not, make it the thing the step counts. (That was the cause in Crabshell's dialogue trial; there can be others.)
