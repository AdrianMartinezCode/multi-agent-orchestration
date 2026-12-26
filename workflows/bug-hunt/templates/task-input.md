---
name: task-input
description: The brief to fill and paste for each kind of subtask, and the commands each agent can run
---
Copy one block, fill every `<...>`, drop a line that does not apply. The agent has not seen your conversation.

## Commands each agent can run
Fill `<commands>` from the repo's commands in `map.md`, keeping only those in the agent's row. Nothing else runs, so ask no agent for the output of another command.

- **Tests** (for `verifier`, `bug-crawler`, `debugger`, `builder`, `reviewer`): `pnpm test`, `pnpm vitest`, `npm test`, `pytest`, `python -m pytest`, `uv run pytest`, `go test`, `cargo test`, `make test`.
- **Install** (those five and `ux-evaluator`): `pnpm install --frozen-lockfile`, `npm ci`.

| Agent | Also |
|---|---|
| `verifier`, `bug-crawler`, `reviewer` | `pnpm check`, `pnpm lint`, `npm run lint` |
| `debugger` | `pnpm check`, `pnpm exec tsc`, `go build` |
| `builder` | `pnpm check`, `pnpm lint`, `npm run lint`, `pnpm typecheck`, `npm run build`, `go build`, `go vet`, `cargo build`, `cargo check`, `pip install`, `.venv/bin/pip install` |
| `ux-evaluator` (no tests) | `pnpm build:web`, `npm run build` |
| `scout` (reads only) | `git log`, `git show`, `git grep`, `git ls-files` |

## map (scout)
```
Workflow: bug-hunt, file: map.md
Target: <absolute repo path>. Base commit: <sha>. Read with `git show <sha>:<path>` if the checkout has moved.
Scope: <what the hunt covers>.
Split the scope into areas of about <minutes> minutes of reading each, at most <areas>, riskiest first. For each: a name and its paths.
Also give: whether there is a UI and how it starts, the install and test commands, and the documents that record accepted decisions.
Safety: do not open .env files, keys, tokens or credential stores, and copy no value that looks like a secret.
End with that map. Do not hunt for bugs.
```

## rig check (verifier)
```
Workflow: bug-hunt, file: map.md
Target: <absolute repo path>. Base commit: <sha>. First `git checkout --detach <sha>`.
Check: executable. Criteria: (1) the dependencies install, and nothing to install is not a failure; (2) the test command runs to the end, whether or not tests fail.
Commands: <commands>. Run the tests once. A dependency step you cannot run is `unknown`: say which.
Limit: about <minutes> minutes.
Safety: do not open .env files, keys, tokens or credential stores, and copy no value that looks like a secret.
End with your verdict, then each command, its result and how long it took, and the tests that already fail.
```

## crawl (bug-crawler)
```
Workflow: bug-hunt, file: crawl.md
Target: <absolute repo path>. Base commit: <sha>. Id prefix: <prefix>, so your findings are <prefix>-1, <prefix>-2 and so on.
Area: <name>. Paths: <paths>.
Decision documents: <paths or none>.
Situations: server down, refused or slow; large data; keyboard only; double click; reload; several tabs; restart in the middle; two users or runs at once.
Commands: <commands>.
Logs you may read: <paths or none>.
Limit: about <minutes> minutes. Write each finding as soon as you have it. Find, do not fix.
Safety: do not open .env files, keys, tokens or credential stores, try a hole with made-up files, and copy no value that looks like a secret. A security finding goes in your file and result only, never in a commit or a note.
End with the absolute path of findings.md, the counts by severity and what you did not reach.
```

## page crawl (ux-evaluator)
```
Workflow: bug-hunt, file: crawl.md
Target: <absolute repo path>. Base commit: <sha>. First `git checkout --detach <sha>`.
Kind: audit, hunting bugs, not design remarks.
Pages and flows: <list>. Open: <URL, or the devserver command that starts the page: `dev` or `start`>. Commands: <commands>.
Decision documents: <paths or none>.
Situations: server down, refused or slow; large data; keyboard only; double click; reload; several tabs; restart in the middle; two users or runs at once. Say which you only simulated.
Besides your report, write each bug as:
### <prefix>-<n> <title>
Area: | Severity guess: critical|major|minor | Confidence: 0-100 | Security: yes|no
Place: path:line
Trigger: exact steps or input
Happens:
Should happen: and why (doc, decision, or plain sense)
Cheapest proof: command, query or test
Limit: about <minutes> minutes.
Safety: do not open .env files, keys, tokens or credential stores, and copy no value that looks like a secret. A security finding goes in your report and result only.
End with the absolute path of your report, the bugs and, under "## Not reached", what you did not try.
```

## second crawl round (bug-crawler, or ux-evaluator for pages)
```
Workflow: bug-hunt, file: crawl.md
Target: <absolute repo path>. Base commit: <sha>. Id prefix: <prefix>, so your findings are <prefix>-1, <prefix>-2 and so on.
This is the second and last round. Look only at what was not reached:
<the paths, pages and situations, from the "Not reached" lists>
Already found, do not report again: <ids and one-line titles>.
Decision documents: <paths or none>.
Open: <for pages, URL or devserver command: `dev` or `start`>. Commands: <commands>. Logs you may read: <paths or none>.
Limit: about <minutes> minutes. Write each finding as soon as you have it. Find, do not fix.
<for ux-evaluator: the finding format of the page crawl brief>
Safety: do not open .env files, keys, tokens or credential stores, use made-up files, and copy no value that looks like a secret. A security finding goes in your file and result only, never in a commit or a note.
End with the absolute path of your findings file, the counts by severity and what you still did not reach.
```

## prove (debugger)
```
Workflow: bug-hunt, file: validate.md
Target: <absolute repo path>. Base commit: <sha>. If `git log --oneline <sha>..HEAD` lists commits, the code has moved: judge against `git show <sha>:<path>` and say so.
Prove these findings. Do not fix them: change no code, only add tests.
<per finding: id, place, trigger, what happens, what should happen>
For each, look for a cheap deterministic check first (a command, query or dry run). Else write a failing test and see it fail for this reason. Then look for the wider class: other places or triggers with the same cause.
Commands: <commands>. Commit the tests with `git add` and `git commit`. The test name and message state the expected rule, not a security hole; a security finding gets no commit, give its proof in your result. If a hook refuses a commit, never skip it: leave the test uncommitted and give the test's text, with its file, in your result.
Limit: about <minutes> minutes.
Safety: do not open .env files, keys, tokens or credential stores, use made-up files, and copy no value that looks like a secret. Save no note about a security finding.
End with your branch (`git branch --show-current`) and exactly one line per finding:
<id>: confirmed | not reproduced | accepted by <decision> | duplicate of <id> — critical | major | minor — proof (test and branch, or command) — wider class or none
The severity is one of these three words:
- Critical: in normal use, data lost or corrupted, a usable security hole, or a wrong action in the human's name.
- Major: a wrong result or a block, with a workaround or in a less common case.
- Minor: the rest.
```

## judge (verifier)
```
Workflow: bug-hunt, file: validate.md
Target: <absolute repo path>. Base commit: <sha>. First `git checkout --detach <sha>`.
Check: model. Judge each claim below; run a command where one settles it.
<per finding: id, place, trigger, what happens, what should happen>
Decision documents: <paths or none>. Commands: <commands>.
Also name the wider class: other places or triggers with the same cause.
Limit: about <minutes> minutes.
Safety: do not open .env files, keys, tokens or credential stores, use made-up files, and copy no value that looks like a secret. Save no note about a security finding.
End with your verdict line, then exactly one line per finding. These lines count, not the overall verdict:
<id>: confirmed | not reproduced | accepted by <decision> | duplicate of <id> — critical | major | minor — proof (test and branch, or command) — wider class or none
The severity is one of these three words:
- Critical: in normal use, data lost or corrupted, a usable security hole, or a wrong action in the human's name.
- Major: a wrong result or a block, with a workaround or in a less common case.
- Minor: the rest.
```

## page judge (ux-evaluator)
```
Workflow: bug-hunt, file: validate.md
Target: <absolute repo path>. Base commit: <sha>. First `git checkout --detach <sha>`.
Kind: feedback. Try to reproduce each claim, and the wider class around it.
<per finding: id, place, trigger, what happens, what should happen>
Open: <URL, or the devserver command: `dev` or `start`>. Commands: <commands>.
Limit: about <minutes> minutes.
Safety: do not open .env files, keys, tokens or credential stores, and copy no value that looks like a secret.
End with exactly one line per finding:
<id>: confirmed | not reproduced | accepted by <decision> | duplicate of <id> — critical | major | minor — proof (screenshot or steps) — wider class or none
The severity is one of these three words:
- Critical: in normal use, data lost or corrupted, a usable security hole, or a wrong action in the human's name.
- Major: a wrong result or a block, with a workaround or in a less common case.
- Minor: the rest.
```

## Rules of a fix
Paste this for `<fix rules>` in the fix and repair briefs. It binds the approach you choose too.
```
A fix never refuses input that the standard or the project's own docs allow. If closing a trigger needs that, keep the behaviour, correct the text that promises too much, and offer the stricter behaviour in your result as the human's choice.
Report a denied command as not run: never get its effect another way, such as through a temporary test file.
```
Paste this for `<refusal check>` in the review and repair check briefs.
```
Also answer: what valid use does this fix now refuse? Try it with input the fixed code did not make, from the standard, the docs or another implementation, and say what you did not run. A choice I made does not exempt a change from this. A valid use now refused is an Important finding and fails the check. A trigger left open to keep a valid use, with the text corrected, counts as covered.
```

## fix (builder)
```
Workflow: bug-hunt, file: fix.md
Target: <absolute repo path>. Start: `git switch -c <package branch> <start commit or branch>`.
Fix these bugs, and only them:
<each bug from bugs.md in full, with every trigger and its verdict line>
Proof tests: read with `git show <proof branch>:<file>` and write the file yourself. Never merge a proof branch. A test that was not committed is on no branch: its text is under its bug above.
For each bug: the failing test first, then the fix, then one commit. A bug you cannot reproduce is returned unfixed, with what you tried.
<fix rules>
Commands: <commands>. Decision-record number, if one is needed: <number or none>.
Tests that already failed at the base commit: <list or none>. Leave them, unless a bug above is why they fail.
Do not push. This repo is <public|private>. A commit message states the new rule, not the hole, and no security finding goes in a decision record or a note.
Limit: about <minutes> minutes. Commit each bug as it is done.
If a hook refuses a commit, never skip it. When your change is why it fails, fix that. When it fails only for tests listed above, leave your work uncommitted and end with your worktree's path (`git rev-parse --show-toplevel`), the files changed and the hook's output.
Safety: do not open .env files, keys, tokens or credential stores, use made-up files, and copy no value that looks like a secret.
End with the branch, the commits, each bug as fixed or returned, and each command you ran with its result.
```

## review (reviewer)
```
Workflow: bug-hunt, file: review.md
Target: <absolute repo path>. Branch: <package branch>. Base: <start commit or branch>.
This is a fix, not a feature. It must fix:
<each original finding in full, quoted, with every trigger>
Answer first: is every trigger covered (one line per bug), and does the fix break something new? Then your usual findings.
<refusal check>
Commands: <commands>. Tests that already failed at the base commit: <list or none>.
Limit: about <minutes> minutes.
Safety: do not open .env files, keys, tokens or credential stores, and copy no value that looks like a secret. Security findings go in your result only, never in a note.
End with your report.
```

## repair (builder)
```
Workflow: bug-hunt, file: <review.md or finish.md>
Target: <absolute repo path>. Start: `git switch -c <branch>-repair <branch>`.
Repair only this:
<the findings or the failing check, in full>
The original findings, with every trigger:
<quoted>
Failing test first, one commit per finding. If the same kind of hole keeps coming back, change the approach instead of adding one more case.
<fix rules>
Commands: <commands>. Do not push. This repo is <public|private>. A commit message states the new rule, not the hole.
Tests that already failed at the base commit: <list or none>. They do not count against your repair.
If a hook refuses a commit, never skip it. When your change is why it fails, fix that. When it fails only for those tests, leave your work uncommitted and end with your worktree's path (`git rev-parse --show-toplevel`), the files changed and the hook's output.
Limit: about <minutes> minutes.
Safety: do not open .env files, keys, tokens or credential stores, use made-up files, and copy no value that looks like a secret. Save no note about a security finding.
End with the branch, the commits and each command you ran with its result.
```

## repair check (verifier)
```
Workflow: bug-hunt, file: review.md
Target: <absolute repo path>. Branch: <repair branch>. First `git checkout --detach <repair branch>`.
Check: executable. Criteria: (1) each finding below is repaired, (2) each trigger of the original findings is covered, (3) the tests pass, apart from those that already failed at the base commit: <list or none>.
<the review findings, then the original findings, in full>
<refusal check>
Commands: <commands>. A dependency step you cannot run does not fail the check when the tests still run.
Limit: about <minutes> minutes.
Safety: do not open .env files, keys, tokens or credential stores, use made-up files, and copy no value that looks like a secret. Save no note about a security finding.
End with your verdict.
```

## final check (verifier)
```
Workflow: bug-hunt, file: finish.md
Target: <absolute repo path>. Branch: <your branch>. First `git checkout --detach <your branch>`.
Check: executable. Criteria: the dependencies install and every check passes. Nothing to install is not a failure, and neither is a dependency step you cannot run when the tests still run.
Commands: <commands, the slow ones split by folder>. Tests that already failed at the base commit: <list or none>. They do not count against the check.
A test that fails and is not in that list: run the full command once more. One that fails both times may be a real race: report it, do not run it again.
Safety: do not open .env files, keys, tokens or credential stores, and copy no value that looks like a secret.
End with your verdict.
```

## browser check (ux-evaluator)
```
Workflow: bug-hunt, file: finish.md
Target: <absolute repo path>. Branch: <your branch>. First `git checkout --detach <your branch>`.
Kind: check. Each bug below should be gone, on every trigger:
<each fixed UI bug in full>
Open: <URL, or the devserver command: `dev` or `start`>. Commands: <commands>. Say what you only simulated.
Limit: about <minutes> minutes.
Safety: do not open .env files, keys, tokens or credential stores, and copy no value that looks like a secret.
End with your report: each bug as gone or still there.
```
