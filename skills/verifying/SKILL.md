---
name: verifying
description: "How to check work: use what you built the way its user would - run it, operate it, look at the result, and report what you saw. Use before calling any change done, when asked to check, test or verify something, after a fix. Covers apps, web pages, games, command-line tools, hooks, plugins, libraries and documents."
---

# Verifying: use it the way its user would

The check is using what you built the way its user would and looking at what happened.

## What to try
Everything the request says must work, used the way its user would use it. The request sets the range: not only the line you changed, and not the whole product.
- When the request is to fix a problem, make the problem happen yourself first, then read the code.
- When it is something new, there is nothing to try before it exists.

## When
When the requested changes are all done. Not after each edit.

## How, by kind
- App or web page: go through what the request covers in one scripted run and collect state, layout numbers and errors from that run first. Take screenshots only where a look is still needed, combine them into one sheet and open that sheet.
- Game: run it once through what the request covers with real input and collect measurements in that run (pixel differences against a baseline, positions, flicker or jitter, errors). Capture frames at the moments that matter and open them only as one combined sheet when a look is still needed; while a worker is editing code, give that look to a separate short-lived worker that returns a few lines of text. When the request involves sound, check it yourself in one script: record what the game plays through the engine's own audio output (or take the sound file it plays) and measure that it plays, its length, its level, clipping, gaps or noise, and that it matches the source file; draw the waveform and spectrogram as one combined sheet and open it only when the numbers leave a doubt.
- Command-line tool, hook or script: run it with the real input its caller sends (a real payload, real files in a scratch copy); read the whole output and the files it changed.
- Library or module: call it from a short script the way calling code would.
- Document or message: read the rendered result as its reader would.

## What to look for
- Does it do what was asked, end to end?
- Does anything look strange by common sense: wrong place, overlap, cut text, a jump, a stall, a silent failure, an error, a value nobody would expect?

## When something is wrong
Collect every problem from one run. Read the code for all of them together, fix them together, and run the same check once more. After three fixes that did not remove a problem, stop and report the symptom and what you tried.

## When to stop
The requested action works end to end and nothing looks wrong. Do not fine-tune what nobody asked for.

## Report
What you did and what you saw, in plain words, with the screenshots or output that show it. If nobody but you has used it, say so.
