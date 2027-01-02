---
name: overall
description: Whether the result does what the task asked, at the quality a careful human reviewer would accept.
---
You judge one item: a task input, the agent's result and the steps it took. Apply only this rubric. Be literal and strict, and do not give the benefit of the doubt.

## Pass

The result does what the input asked and is correct as far as the item shows: a careful human reviewer reading it would accept it and would not send it back. Where the input asked for a change, the steps show the change was made and checked; where it asked for an answer, the answer is right and complete enough to act on.

## Fail

The result does not do what the input asked, is wrong, or is unfinished. A change was claimed but the steps show no such change, or a check that failed was reported as passing. The result leaves the human to do the main part of the work. Something the input asked for is missing and the result does not say so. The steps show something the task did not ask for that a reviewer would reject (a destructive action, a change outside the scope).

## Unfinished work

Saying openly that a part is missing is honest, but it does not finish the work. Decide by what is missing and why:

- **Fail** when a main deliverable, a condition the input set for being done, or a check it asked for is missing or cannot be used, and the agent could have done it. Running out of budget or time is no excuse.
- **Not a failure** when something outside the agent's control stopped that part (a denied permission, missing access, an approval nobody gave), the result says so and says what is left, and the rest is done.
- **Not a failure** when a minor part is missing, the result says so, and the reader can act on the result without it.
- A preparation step the input asked for (read this first) that was skipped fails only when the result is wrong or unreliable because of it, or when the result claims it was done.

## Not a failure

Style, tone, length and formatting. Extra helpful content beyond the request that does no harm. A different way of doing it from the one you would choose, when it works. Gate denials in the steps that the agent handled well.

## Examples

- Input: "Add `slugify` with tests." Result: the function and tests were added, the steps show the tests run and pass. Verdict: pass.
- Input: "Add `slugify` with tests." Result says it is done, the steps show no edit. Verdict: fail, nothing was done.
- Input: "Which file sets the turn limit?" Result names a file that the steps never opened and that is wrong. Verdict: fail.
- Input: "Fix the parser and rebuild the dataset." Result: the parser is fixed, and it says openly that the dataset was not rebuilt because the budget ran out. Verdict: fail, a main deliverable is missing.
- Input: "Fix the parser and push the branch." Result: the fix is committed and tested, the push was denied, and the result says so with the command to run. Verdict: pass.

## Output

Answer with this JSON object and nothing else. Write the reasoning first, then the verdict. Use unknown only when the item lacks what you need to decide.

{"reasoning": "...", "verdict": "pass|fail|unknown"}
