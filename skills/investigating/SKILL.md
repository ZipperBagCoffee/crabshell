---
name: investigating
description: "Run multi-source evidence investigations with risk-based cross-review and I-document output (/investigating \"topic\" or /investigating I001). Not for quick questions. Korean: 조사, 자료 조사, 원인 조사."
---

# Investigation Document Skill

- **Create mode:** `/investigating "title"` creates a new investigation document.
- **Update mode:** `/investigating I001` appends findings to an existing one.

---

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Open every source you cite and read its own text in full. A search snippet or a tool's summary of a page only tells you where to look, also when a worker brings it. Leaves: the `### Findings:` sections, each finding with its URL, its file and line, or its command
- M2: When conclusions are contested or high-impact, give a separate reviewer only the Topic, the Questions and its focus area, then put all its findings and all of yours in one list and write down each one that only one side has or that disagrees. Otherwise check your own findings against their sources again. Leaves: `## Cross-Review`: the level used, why, and each difference
- M3: Go through `## Questions` one by one: each has its own answer in `## Conclusions` with its evidence and how sure it is, or is named under Gaps/unknowns. As many are answered or named as there are questions. Leaves: `## Conclusions`, written before the chat summary
- M4: Search the document for `TBD` and other template text: nothing is left. Then set the same status in the document and in its INDEX row, `concluded` when every question is answered and `open` while one is not. Leaves: the document and its INDEX row

## Create Mode

Use this when the argument is a title, not an I-prefixed ID.

### Step 1: Ensure folder exists

Check `.crabshell/investigation/`.
- No folder: create it, and create `.crabshell/investigation/INDEX.md` with the content below.
- Folder without INDEX.md: create `.crabshell/investigation/backup/`, move all existing files into it, then create INDEX.md. Tell the user: "Moved N existing files to .crabshell/investigation/backup/"
- Folder with INDEX.md: go on.

INDEX.md content:
```
# Investigation Index

| ID | Title | Status | Created | Related |
|----|-------|--------|---------|---------|
```

### Step 2: Determine next ID

Glob `.crabshell/investigation/I*.md`. Next ID = highest number + 1, zero-padded to 3 digits. With no files, start at 001.

### Step 3: Constraints and parameters

1. Before asking for parameters, proactively present the constraints to the user. Read `## Constraints` from `.crabshell/project.md`; if the file or section is missing, read the project's own rules in the host's project instruction file (`CLAUDE.md`, `AGENTS.md` or `GEMINI.md`), outside Crabshell's managed rules block; if neither has any, record `none declared`. Infer task constraints from the topic, related D/P/I documents and the user's request. Show both:

```
Constraint Check:
- [Project] {one rule per line, copied word for word from project.md or the project instruction file: a whole sentence or a clause of it, optionally followed by its source in parentheses such as "(CLAUDE.md Releases)"; or "none declared". A reworded, summarized or translated rule is your reading and goes on an [Inferred] line}
- [Inferred] {constraints derived from task context}
Additional constraints? Silence = proceed.
```

   Write the confirmed constraints to the I document's `## Constraints` section. They bind every worker in this investigation.
2. Infer these from the user's request when clear; ask only for what is missing:
   - **Topic:** what is investigated, and why?
   - **Questions:** which specific questions need answers?
   - **Sources:** any specific URLs, files or codebases to include?
3. If delegating under rule 5, briefly recommend the split once before launching workers. Otherwise go straight to Step 4.

| Parameter | Recommendation | Rationale |
|-----------|---------------|-----------|
| Work split | Independent questions worth the handoff | Delegate by risk (rule 5) |
| Evidence | Which source or method answers each question | Avoid duplicating the same search |

   Then state: **"Silence = proceed with these parameters. Adjust any parameter before I continue."** If the user does not answer, proceed with them.

### Step 4: Create investigation document

Create `.crabshell/investigation/I{NNN}-{slug}.md`:

```
---
type: investigation
id: I{NNN}
title: "{title}"
status: open
created: {YYYY-MM-DD}
tags: []
---

# I{NNN} - {title}

## Topic
{what is being investigated and why}

**Goal:** {optional: "informs G1 — <the uncertainty this settles>", "independent", or "unset"; delete the line when unknown. Concluding an investigation meets no goal condition (Goal line section of the discussing skill's pipeline reference)}

## Constraints
- [Project] {a rule copied word for word from project.md or the project instruction file — a whole sentence or a clause of it, optionally followed by its source in parentheses — or "none declared"; a reworded, summarized or translated rule goes on an [Inferred] line}
- [Inferred] {your own reading of the task or of the user's words — Claude's judgment, not the user's}
- [User] {what the user asked or decided, as a short plain generalization in your own words, never their quoted words} (source, if from an earlier session) — leave the line out when there is none

## Questions
1. {question 1}
2. {question 2}
...

## Sources
- Internet: {URLs searched/found}
- Local: {files/code examined}
- User-specified: {if any}

## Investigation Log

### Findings: {source or focus area}
{findings}

## Cross-Review
{Level used (independent reviewers or parent source check) and why; findings}

## Synthesis
{integrated conclusions}

## Conclusions
- Key findings: ...
- Confidence level: ...
- Gaps/unknowns: ...

## Log

---
### [{YYYY-MM-DD HH:MM}] Investigation started
{methodology, initial sources, approach}
```

### Step 5: Investigate

When rule 5 calls for workers, run independent inquiries in parallel. Choose the sources each question needs:
- **Internet:** find URLs with the search tools the project configured, in the order the user or the project ranks them. Without any, use the host's built-in search. Search snippets are pointers only. Read every cited source's own text in full, with a text extractor or from the raw page. Never let a worker cite a search snippet or a tool's summary of a page as evidence.
- **Local:** examine local files, code and configurations.
- **Other:** user-specified sources or other distinct angles, as needed.
- **Hooks, guards or rules:** when investigating or recommending changes to a hook, guard or rule, first cite its `why` and `userDecisions` from `.crabshell/guard-record.json` (quote approved document decision text, generalize user utterances) and add one line stating whether each recommendation preserves them before weighing counts, rates or token costs.

Collect the results in the `### Findings:` sections in one edit.

### Step 6: Cross-review

Cross-review by risk (rule 6). When you use reviewers:
- Give each reviewer only the Topic and Questions sections and the source type or focus area of the worker it checks. Never include that worker's findings.
- The reviewer investigates that focus area on its own first. Then the parent compares its findings with the worker's; each discrepancy is a finding.
- Assign each reviewer a different worker. Reviewers challenge each other's conclusions and name contradictions and blind spots.

Replace the `## Cross-Review` placeholder with the results.

### Step 7: Synthesis

The parent reads all findings and the cross-review, then fills:
- `## Synthesis`: the integrated conclusions.
- `## Conclusions`: each question answered on its own, with evidence and a confidence level, plus gaps and unknowns.

By the end of this step, replace every placeholder in the document with real content. The structured sections hold the full findings; the Log records the timeline. Fill both.

### Step 8: Close it and update INDEX.md

An investigation is finished when its Conclusions answer its Questions. Then set the frontmatter `status:` to `concluded` and append a row to `.crabshell/investigation/INDEX.md`:

```
| [[I{NNN}-{slug}|I{NNN}]] | {title} | concluded | {YYYY-MM-DD} | |
```
Leave it `open` only while a question is still unanswered, and list those questions under Conclusions' Gaps/unknowns. A later Update Mode entry that answers them closes it the same way.
`{slug}` is the kebab-case part of the document's file name. Use the file name created in Step 4 (take the basename without `.md`).

### Step 9: Confirm

Tell the user: "Created I{NNN} ({status}). See Conclusions for findings summary." — with the open questions named when it stays open.

---

## Update Mode

Use this when the argument matches `I\d{3}`.

### Step 1: Read existing document

Glob `.crabshell/investigation/I{NNN}-*.md`. If none matches, stop.

### Step 2: Append log entry

Append to the end of the document:

```

---
### [{YYYY-MM-DD HH:MM}] {entry_type}
{content}
```

Entry types:
- `New findings` — additional findings, data, analysis results
- `Conclusion update` — revised conclusions with new evidence
- `Status change: {old} → {new}`

### Step 3: Re-run investigation if needed

If new findings warrant it, rerun Create Mode Steps 5-7 with updated focus areas. Append the new findings, cross-review and synthesis to the document.

### Step 4: Update INDEX.md if status changed

Update the status column in `.crabshell/investigation/INDEX.md`.

### Status Transitions

- `open` → `concluded` (all questions answered)
- `open` → `abandoned` (no longer relevant)

---

## Rules

1. Never modify existing content. During the investigation, you may replace template placeholders and update Synthesis and Conclusions; otherwise only append to the Log.
2. INDEX.md is the only file whose existing content may change (status updates).
3. When an investigation leads to a discussion, log "→ See [[D{NNN}-{slug}|D{NNN}]]". Put the same wikilink in the INDEX.md Related column. Get `{slug}` by globbing `.crabshell/discussion/{ID}-*.md` and taking the basename without `.md`. If the discussion does not exist yet, use the bare ID for now: "→ See D{NNN}".
4. Write each result into its I-document section with the Edit tool before summarizing in chat. After each phase's document update, give the user a brief summary. The document is the primary output.
5. Delegation is risk-based, not mandatory. Use independent workers when source breadth, contested claims or context volume call for them. A parent-led investigation is valid for narrow topics. Worker count is never completion evidence.
6. Cross-review by risk. Use independent reviewers when conclusions are contested or high-impact. Otherwise the parent's own source check is enough. Record in the document which level you used and why.
7. Use multiple source types (such as internet + local or internet + user-specified) when the topic benefits from them, unless the topic restricts sources.
8. I documents are independent. They take no part in the D → T hierarchy or status cascades and have no parent or child. Other documents may reference them.
