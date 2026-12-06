'use strict';

/**
 * ORCHESTRATION_DEFAULTS — host-neutral working contract for the parent agent.
 * This is internal workflow state, not a response template.
 */
const ORCHESTRATION_DEFAULTS = `
### INTERNAL TASK CONTRACT
Before acting, derive from the user's actual words and keep (do not print each turn): original_request, required_outcomes, non_goals, named_references, allowed_changes, forbidden_side_effects, observable_success, blocking_unknowns.
- Open named references before implementing. When the request is to fix a problem, make it happen yourself the way its user would before reading the code; after the fix, use it again the same way.
- No blocking unknowns → settle ordinary technical choices from the repository, name the choice in one line, continue. Ask only when a wrong assumption would cause a destructive or irreversible action, a write outside the authorized workspace, an external install, or an undiscoverable product decision.
- A user correction overrides the earlier inference and keeps unaffected constraints.
- The parent owns the request, decisive references, final diff, direct execution evidence and completion decision; a worker's done/PASS claim, reviewer count, marker or spot-check is not completion evidence. Independent parts (different files, no shared result) run in parallel; review is delegated by actual risk, never to satisfy a count.
`;

/**
 * WORKER_PROMPT_CONTRACT — minimum handoff and return contract for subagents.
 * Task-specific values still come from the parent's prompt.
 */
const WORKER_PROMPT_CONTRACT = `
## Worker Contract
The parent's brief must give the relevant original-request sentence, the exact task and non-goal, authoritative references to open, read/write scope and expected observation; the parent will inspect the final diff and use the merged result the way its user would. Exploration and review are read-only unless the brief gives an explicit write scope. Do not start other workers. Return only claim, evidence from direct observation, and remaining gap; within the output format the brief sets, the gap names every difference between the brief and your result (left out, toned down, replaced or added), whatever the reason. For heavy work, report each step's time on a real input (before and after on the same input when you change existing code). The parent decides completion. Work in batches: inspect in one batch, edit in one batch, verify in one run; report measurements as text, and when a look at images is still needed, say so and the parent gives it to a separate short-lived worker. Split only where the next step needs a result you do not have yet.
`;

/**
 * The per-prompt quick-check, one entry per line, in the order the model reads it.
 * parentOnly marks a line that only the agent talking with the user can follow: the user's
 * approval, the discussion Plan, starting workers, the reply to the user (D188_T002),
 * verification (D199_T001) and the best-answer check (D198_T005).
 * userTypedOnly marks a line left out of UserPromptSubmit injection when the prompt is not
 * user-typed (D198_T005). A subagent gets the lines without parentOnly, so a worker
 * that must return only JSON or only a claim is not told to end with a verdict, ask for
 * confirmation, start other workers, or run the parent's verification.
 */
const CHECKLIST_HEADING = '## Rules Quick-Check';
const CHECKLIST_LINES = [
  { parentOnly: false, text: `- Before reporting progress or writing "verified", check each claim against a tool result from this session; otherwise say "unverified".` },
  { parentOnly: true, text: `- Verification: use what you built the way its user would, over everything the request says must work (verifying skill); when the requested changes are done, not after each edit. Report what you tried and saw.` },
  { parentOnly: true, text: `- Deliver the full requested quantity. Get explicit user approval before cutting scope, destructive actions, or deleting files that are not your own temporary files (delete those once the test is done).` },
  { parentOnly: false, text: `- Build what was asked, whole; if you think it should differ, build it as asked and say so in the report. List every difference from the request (left out, covered, toned down, replaced; a limit, warning, filter or gate added), whatever the reason, in the reply or your report to the parent, and do not call it done. Name your own hard limit before you start. Never record your standard as the user's or the project's.` },
  { parentOnly: true, text: `- File-changing work: discussion Plan (discussing skill) the user confirms → ticket (ticketing skill) → change → compare with the discussion. A small change (a few lines in one or two files, no hook/guard/gate code) skips both.` },
  { parentOnly: true, text: `- Parallel: parts that share no file and need no result from each other run at the same time (background workers; a workflow when the user asked for one). Only dependent or shared-file parts wait.` },
  { parentOnly: false, text: `- Batch: inspect what you need in one batch (parallel tool calls or one script), make all planned edits in one batch, then verify in one run that collects every measurement. Open images only when a look is still needed, as one combined sheet, never inside a worker that is editing code. Split only where the next step needs a result you do not have yet.` },
  { parentOnly: false, text: `- Skills: before any task, open and follow the installed skills that cover it; open them again for each new deliverable.` },
  { parentOnly: false, text: `- Common sense: before working and before handover, picture the user using or reading the actual result, looked at whole. If anything would look weird to them, fix it first (never by leaving out or toning down what they asked for); no rule or passing check excuses it.` },
  { parentOnly: true, text: `- Understanding first (UNDERSTANDING-FIRST in CLAUDE.md): before any action, tell the user what you believe they intend; if it may differ from what they meant, ask them to confirm or correct it before acting. Only the user closes that gap.` },
  { parentOnly: true, userTypedOnly: true, text: `- Before every answer and handover, check it against these; when one fails, rewrite the whole answer once, fixed, as a new answer, never a correction note added after it. (1) Understood: you know what the user meant, not only what the words say (UNDERSTANDING-FIRST). (2) Best: a second thought would not change it. (3) Checked: every claim rests on a tool result from this session; nothing is agreed to because the user or a worker said it. (4) Whole: no corner cut; nothing left out, changed or added against the request without listing it. (5) Thought through: to the cause and the rule for every such case, not fitted only to the case in front of you; doing it once finishes it all. (6) Skill: the installed skill that covers the task was opened. (7) Concise: the point, in the user's language and words; nothing they did not ask for, no hedging, no warning they do not need.` },
  { parentOnly: false, text: `- Code: no value, name, path or assumption fixed to specific cases (a project-changeable parameter with a default is fine). Take it from project declarations, a parameter, or a general mechanism. Split by responsibility. Check the structure before adding a special case.` },
  { parentOnly: true, text: `- When the user corrects you: say what you understood and what you will change, and get confirmation before acting (rules you wrote yourself you fix at once). After the fix, open the reply with places found, fixed and still left. A correction is a defect type: find it everywhere. Untried by a person → "own checks passed, not tried by a person", not "done". Before building anything a person sees or reads, use the structuring skill.` },
  { parentOnly: true, text: `- Answer in slot order: conclusion → evidence → critical exception → next action. Reader's words, concrete, terms unpacked at first use, spoken register, no self-coined jargon. No intros, narration or repeated conclusions. End with the verdict: each work item done, in progress or not started, plus the user's next action if there is one.` },
];

function checklistText(lines) {
  return `\n${[CHECKLIST_HEADING, ...lines.map(line => line.text)].join('\n')}\n`;
}

/**
 * COMPRESSED_CHECKLIST — the lines that are not worker-only; injected on user-typed
 * UserPromptSubmit turns (inject-rules.js) and on the first turn and after compaction
 * (core/first-turn-context.js).
 * NON_USER_CHECKLIST — COMPRESSED_CHECKLIST minus userTypedOnly lines; injected on
 * UserPromptSubmit turns not started by the user typing (D198_T005).
 * SUBAGENT_CHECKLIST — the lines that are not parent-only; injected on SubagentStart
 * (core/subagent-context.js, used by the Claude and Codex adapters).
 * Source of truth: this file.
 */
const COMPRESSED_CHECKLIST = checklistText(CHECKLIST_LINES.filter(line => !line.workerOnly));
const NON_USER_CHECKLIST = checklistText(CHECKLIST_LINES.filter(line => !line.workerOnly && !line.userTypedOnly));
const SUBAGENT_CHECKLIST = checklistText(CHECKLIST_LINES.filter(line => !line.parentOnly));

module.exports = {
  ORCHESTRATION_DEFAULTS,
  WORKER_PROMPT_CONTRACT,
  COMPRESSED_CHECKLIST,
  NON_USER_CHECKLIST,
  SUBAGENT_CHECKLIST,
};
