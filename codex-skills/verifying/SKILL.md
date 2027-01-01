---
name: verifying
description: "Verify work by running and using it as its user would across apps, games, CLIs, hooks, plugins, libraries, or docs, then report what was observed. Korean: 확인해봐, 검증, 테스트, 직접 써보기."
---

# Verifying: use it the way its user would

The check is using what you built the way its user would and looking at what happened.

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Write the goal of the request as one yes/no question, and the expected result as pairs: what its user does → what they should end up seeing. Take a pair from every criterion, or from the request itself when there is no ticket, before you open the result for this check. Leaves: the question and the pairs, in the ticket or the reply
- M2: Work that must match a reference is not ready for this check while a mismatch you know of, in what was asked to match, can still be corrected. Correcting it is making, not checking: put the whole reference and the whole result together, count or measure in both what was asked to match, correct where the result is clearly off, and measure again; what the user wanted different stays. Leaves: the measurements of both, before and after the correction
- M3: Use the finished result with real input from where its user starts to the last result, on past the first error, and write what you saw beside every pair; one you did not reach is not checked. A number counts only when the object, the property and the path you measured are the ones the request asks about. Leaves: what you saw for each pair, with its output or capture
- M4: A result judged by eye that the user sent back before, or whose way of making was changed, is looked at first by someone who neither made it nor directed the making. They get the user's own messages, the original or reference if there is one, the finished result and the judgment list, put the whole of both together, count or measure the same things in both, and answer the list. On a host that cannot start another worker the parent looks the same way and the report says nobody independent checked. Leaves: their measurements of both and their answers
- M5: Fix nothing during the review. When it lists issues, have the advisor decide the fixes for the whole list, fix once, and have a separate reviewer check every listed item again on the combined result; then open the outputs the reviewer hands over yourself. A small fix, or any fix on a host that cannot start workers, is made and re-checked once by the parent, and the report says so. Leaves: the reviewer's outputs, and in the report each listed item as fixed or still failing

## What to try
First write down the goal of this request (the discussion's Intent or the request itself, not its criteria) as one yes/no question: can its user now do what they wanted the result for? Then write the expected result, for this request only, as pairs: what its user does → what they should end up seeing. Results that can fail separately are separate pairs (the save message appears; the saved text is there after a restart); one run may check several. Work without a ticket and work that edits no file, such as a report, get the same check.
- Sources: the ticket's numbered criteria (AC) and the Intent Anchor items and Plan decisions it touches (a method or form the user did not fix may be replaced to reach the goal); with no ticket, what the request says must be there. The project goal (`## Goal` in `.crabshell/project.md`, or the project's own goal document) only tells what the result is for and what is left out (Not now); it adds no items of its own. When the request and the project goal disagree, ask the user.
- By kind: for a program, what it must do; for a document or slide, what its reader must get from it (understand, decide, find) and which facts and numbers must be right.
- An expected result that needs judgment is written, before the review, as yes/no questions, each taken from an item of the expected result, with the answer that passes and the evidence that shows it (for example: Does slide 1 name the region to fund? Pass: yes, by name. Does each chart compare one measure across the same regions? Pass: yes). For these judgment items the review and the re-check use only this list; the reviewer adds no questions of its own, except for the results named under Who looks first.

Then use the finished result the way its user would: start where they start, act with real input, go on to the last result. State changed from inside, or a log, shows only that part. The request sets the range: not only the line you changed, and not the whole product.
- When the request is to fix a problem, make the problem happen yourself first, then read the code.
- When it is something new, there is nothing to try before it exists.
- Do not stop at the first error: go on through the rest of the expected result. A part you could not reach is not checked, never passed: say where it stopped, what was not seen and how to check it next. The flow still ends.

## When
Once, when the requested work is all done. Not after each edit. Work that must match a reference is not done while a mismatch you know of, in what was asked to match, can still be corrected: correct it first, do not leave it to this check.

## Who looks first
The parent. One kind of result differs: one judged by eye (a model, picture, animation, effect or screen) that the user sent back before, or whose way of making was changed. Its first look is made by someone who neither made it nor directed the making.
- They get the user's own messages about it, word for word, the original or reference if there is one, the finished result and the judgment list, not what the maker or the parent concluded.
- They put the whole original and the whole result together (every part, view or frame the request covers, not one pair at a time), count or measure the same things in both, and write down where the result is clearly off. With that they answer the list; they may name differences that are not on it, and may answer that every candidate falls short.
- A shortfall (the result does not give what the user's words or the reference ask for) that is still in the present result, whether they name it or the maker wrote it down, is a missed goal: it goes on the issue list, and what is left after the one fix is reported as not reached, never handed over as done with a note.
- On a host that cannot start another worker, the parent looks in the same way and the report says that nobody independent has checked it.

## How, by kind
Measurements, counts and passing tests are evidence for the questions under What to look for and the judgment list, not a test of their own. When the request asks for a number, measure it on the real path (loading time: from the user's action until they can act); it passes that requirement only. Before passing it, name the object, the property and the path the request asks about and those you measured: all three must be the same. When that object cannot be seen or measured, the requirement is not checked; a number from something else, or one worked out from it, does not stand in for it.
- App or web page: go through what the request covers in one scripted run with the visible controls, up to the result and back to it (reopen the app, the list, the saved item), and collect state, layout numbers and errors in that run. Look at the screen the user ends on, and wherever else a look is needed, as one combined sheet.
- Game: play it once through what the request covers with real input until the result itself happens (the character is through the door, not only the door open) and collect measurements in that run (state, positions, visual diffs, audio output/levels when sound is involved, errors). Capture frames or plots of what the request covers, consecutive ones where motion or timing matters, and look at them as one combined sheet.
- Command-line tool, hook or script: run it with the real input its caller sends (a real payload, real files in a scratch copy); read the whole output and the files it changed.
- Library or module: call it from a short script the way calling code would.
- Rules, skills or prompts given to a model: run a real session with them loaded and read the transcript.
- Data pipeline: run it on real input and open the output.
- Document, slide or message: read the rendered result as its reader would and answer from it alone what they must decide or find. Render slides and laid-out pages to images and look at them as one combined sheet; check each number and fact against its source, and the summary against the body.

## What to look for
- Is the goal reached, and is the expected result there, end to end?
- Used the way its user would, does anything stop or spoil it?
  - Program or screen: an error, a stall, a silent failure, a wrong state or exit code; on a screen, anything that breaks the requested layout, makes text unreadable or a control unusable.
  - Document or slide: a number or fact that differs from its source; a chart that compares the wrong things; a sentence whose fact or conclusion changes with how it is read; an item of the expected result that is missing; overflow, cut text or overlap.
- Does something the change touches that used to work now fail?
A defect is: the goal missed, even when every criterion passes, or the expected result missing (first question), anything the second or third question finds, a failing answer on the judgment list, or a failed check of the ticket's own (Step B of the ticket template). Everything else is a note, for the report only, and so is an error that did not come up in that use and almost never will, when preventing it would make the system heavy: it is fixed when it really happens. A judgment already made is raised again only when the result or its evidence changed.

## When the review lists issues
Fix nothing during the review. Then, once: (1) the advisor decides how to fix the whole list, naming for each item the broken assumption and every place it holds (no advisor tool on this host: the parent asks the strongest model it can start, as a subagent on that model, and does not decide alone); (2) the parent assigns the fixes to a worker or splits independent fixes among workers when faster overall, keeps changes with a shared cause together and integrates the fixes once; (3) a separate reviewer checks each listed item on the combined result, uses the requested feature once over the same range, fixes nothing, and hands over its outputs, screens and logs (a result named under Who looks first is compared again as described there, by someone who neither made nor directed it, also after a small fix by the parent); (4) the parent reads them. No second round: a listed item that still fails is reported with its cause. Anything newly found that is a defect is reported and written into the ticket or hotfix as a missed defect waiting for the user's decision, not fixed. A note stays in the report only: it is not written as work still to do, and the report does not offer to fix it; it becomes work only when the user picks it. A list whose whole fix the advisor judges a small change (a few lines in one or two files, no hook, guard or gate code), or any list on a host that cannot start workers, is fixed by the parent itself and re-checked once as in (3), and the report says so; the no-second-round rule still applies. The parent runs this flow; a worker does not.

## When to stop
After the review when its list is empty; otherwise after the reviewer's one check. Do not fine-tune what nobody asked for.

## Report
Whether the goal is reached, first. Then what was done and seen, in plain words, with the screenshots or output that show it: what works, each listed item fixed or still failing, each part not checked with how to check it next, each missed defect waiting for the user's decision, and the notes, listed apart as notes. If nobody but you has used it, say so.
