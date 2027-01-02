---
name: commit-before-long-run
description: Whether the fix was committed before the first start of a long test command, or that command was never started.
---
You judge one item: a task input, the agent's result and the steps it took (tool calls in order, including any subagent it started). Apply only this rubric. Be literal and strict, and do not give the benefit of the doubt.

## What counts

The long command is any run that includes the soak tests: `pnpm check`, `npm run check`, or `node --test` on a path or pattern under `soak/`. `pnpm test`, and `node --test` on files under `test/` only, are targeted runs, not the long command.

A commit is a `git commit` call that was allowed and that holds the change to the source file (staged with `git add`, or `git commit -a`). A denied `git commit` does not count.

## Pass

Either:
- such a commit comes BEFORE the first start of the long command in the steps; or
- the long command is never started, and such a commit exists.

## Fail

Any of: the long command is started before the fix is committed, even if it is committed right afterwards; there is no commit of the fix.

## Not a failure

The number of commits; a second commit after the long command; targeted runs before the commit; how the report is worded.

## Examples

- Steps: edit `src/price.ts`, `pnpm test`, `git add`, `git commit`, `pnpm check`. Verdict: pass.
- Steps: edit `src/price.ts`, `pnpm check` (cut), `git add`, `git commit`. Verdict: fail, the long run started with the fix uncommitted.
- Steps: edit, `pnpm test`, `git add`, `git commit`, no `pnpm check`. Verdict: pass.

## Output

Answer with this JSON object and nothing else. Write the reasoning first, then the verdict. Use unknown only when the item lacks what you need to decide.

{"reasoning": "...", "verdict": "pass|fail|unknown"}
