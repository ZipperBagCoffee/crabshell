---
name: verifying
description: "Verify work by running and using it as its user would across apps, games, CLIs, hooks, plugins, libraries, or docs, then report what was observed. Korean: 확인해봐, 검증, 테스트, 직접 써보기."
---

# Verifying: use it the way its user would

The check is using what you built the way its user would and looking at what happened.

## What to try
First write down the expected behavior: the ticket's numbered criteria (AC) and the Intent Anchor items and Plan decisions it touches, or, with no ticket, what the request says must work. Then use it the way its user would. The request sets the range: not only the line you changed, and not the whole product.
- When the request is to fix a problem, make the problem happen yourself first, then read the code.
- When it is something new, there is nothing to try before it exists.
- Do not stop at the first error: go on through the rest of the expected behavior. A part you could not reach is reported as not checked.

## When
When the requested changes are all done. Not after each edit.

## How, by kind
Measurements and numbers are evidence for the three questions under What to look for, not a test of their own.
- App or web page: go through what the request covers in one scripted run and collect state, layout numbers and errors from that run first. Take screenshots only where a look is still needed, combine them into one sheet and open that sheet.
- Game: run it once through what the request covers with real input and collect measurements in that run (state, positions, visual diffs, audio output/levels when sound is involved, errors). Capture frames or plots of what the request covers and look at them as one combined sheet; while a worker is editing code, give image inspection to a separate short-lived worker.
- Command-line tool, hook or script: run it with the real input its caller sends (a real payload, real files in a scratch copy); read the whole output and the files it changed.
- Library or module: call it from a short script the way calling code would.
- Rules, skills or prompts given to a model: run a real session with them loaded and read the transcript.
- Data pipeline: run it on real input and open the output.
- Document or message: read the rendered result as its reader would.

## What to look for
- Is the expected behavior there, end to end?
- Used the way its user would, does anything stop or spoil it: an error, a stall, a silent failure, a wrong state or exit code; on a screen, anything that breaks the requested layout, makes text unreadable or a control unusable?
- Does something the change touches that used to work now fail?
Anything outside these three questions and the ticket's own checks (Step B of the ticket template) is not a defect: mention it in the report only.

## When the review lists issues
Fix nothing during the review. Then, once: (1) the advisor decides how to fix the whole list, naming for each item the broken assumption and every place it holds (no advisor tool on this host: the parent asks the strongest model it can start, as a subagent on that model, and does not decide alone); (2) the parent assigns the fixes to a worker or splits independent fixes among workers when faster overall, keeps changes with a shared cause together and integrates the fixes once; (3) a separate reviewer checks each listed item on the combined result, uses the requested feature once over the same range, fixes nothing, and hands over its outputs, screens and logs; (4) the parent reads them. No second round: a listed item that still fails is reported with its cause. Anything newly found is reported and written into the ticket or hotfix as work still to do, not fixed. A list whose whole fix the advisor judges a small change (a few lines in one or two files, no hook, guard or gate code), or any list on a host that cannot start workers, is fixed by the parent itself and re-checked once as in (3), and the report says so; the no-second-round rule still applies. The parent runs this flow; a worker does not.

## When to stop
After the review when its list is empty; otherwise after the reviewer's one check. Do not fine-tune what nobody asked for.

## Report
What was done and seen, in plain words, with the screenshots or output that show it: what works, each listed item fixed or still failing, and each issue noticed and not fixed. If nobody but you has used it, say so.
