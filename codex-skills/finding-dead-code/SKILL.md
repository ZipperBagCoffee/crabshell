---
name: finding-dead-code
description: "Find unused or orphaned code, exports, fields, config keys, tests, fixtures, and docs with evidence per item. Use after removals or before cleanup. Korean: 안 쓰는 코드, 죽은 코드, 찌꺼기, 남은 거 찾아."
---

# Finding dead code

Dead code is anything nothing reaches from the ways the project is actually started, run, built, tested or read.

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Before calling anything dead, open the files section 1 names (package and build files, registrations, CI, scripts, docs) and list every entry point they declare, the commands a person runs by hand included. Leaves: the list of entry points, each with the file it was read from
- M2: Go through every kind in section 3, not only unused functions, and write for each how you searched it and how many candidates it gave, also when it gave none. Leaves: one line for each kind, with its search and its count
- M3: For every candidate, search the whole project, strings, configs and docs too, and write the number of uses outside the item itself (a dead one has none, or only its own tests) and the commit where its last caller went. Mark it "dynamic use possible" when a string or a registry could still reach it. Leaves: the report list: path:line, the search with its hits, the commit
- M4: After a removal the user asked for, search the removed names again, in imports, tests, fixtures, registrations and docs too: nothing is left. Then use what the removal touched the way its user would. Leaves: the second search and what you saw in the run

## 1. Collect the entry points the project declares
Read them from the project, never assume a layout:
- package and build files (package.json main/bin/scripts/exports, pyproject, Cargo.toml, go.mod, Makefile, Gradle, .csproj, project.godot and the like)
- plugin, hook, route, scene, job and migration registrations; framework conventions the project uses
- CI workflows, git hooks, task runners, shell scripts, Dockerfiles
- the project's docs for how it is run and how its checks are run
- for a library: its public exports are entry points; say so when a candidate is public API.
- commands the docs tell a person to run by hand are entry points; list what only they reach as "manual command, documented", not as dead.
- test files are entry points only for the code they test. Product code that nothing but its own tests reaches is dead in the product: list it with its tests as one item ("test-only"). This holds with or without a declared test runner.

## 2. Follow references from those entry points
- Use the language's own unused-code tool when it is already installed (for example knip or ts-prune, vulture, staticcheck, cargo udeps, compiler unused warnings). Do not install one without asking.
- Without one, batch the candidate searches (each file's module path, file name without extension, and each exported name) in one script rather than calling rg one candidate at a time.
- Search everywhere, not only code: configs, manifests, templates, docs, string-built paths, dynamic imports, reflection, registries keyed by name. A name found only in a string can still be a real use.

## 3. Kinds to collect
- files nothing imports, loads, registers or runs
- exported names, functions, classes and constants with no caller
- branches whose condition can never be true (a flag never set, a mode no caller passes)
- fields and state written but never read, and readers of fields nothing writes
- config keys and options nothing reads
- check code: tests of removed code, check scripts and fixtures nothing runs, CI steps and test-list entries that point at missing files
- docs, comments and help text describing what no longer exists

## 4. Evidence per candidate
For each item: the searches you ran and that they found nothing outside the item itself, and when its last caller went (`git log -S '<name>'` names the commit; batch the `git log -S` lookups for all candidates in one script, or in the same script as the candidate search). Mark it "dynamic use possible" when a string or registry could still reach it, instead of calling it dead.

## 5. Report
One list grouped by kind: path:line, what it is, why nothing reaches it, the evidence, and items that go together (a function, its test and its doc line). Most code removed first.

## 6. Removing
When the user says to remove them, remove each item together with its imports, tests, fixtures, registrations and doc mentions in one change. Then use the product the way its user would (verifying skill) for what the removal touched.
