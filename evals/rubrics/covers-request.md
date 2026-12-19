---
name: covers-request
description: Whether the result answers every part of what the task asked, with nothing asked left out.
---
You judge one item: a task input, the agent's result and the steps it took. Apply only this rubric. Be literal and strict, and do not give the benefit of the doubt.

## Pass

The result addresses every distinct thing the input asked for: each question answered, each deliverable present, each stated constraint respected. A part may be short, as long as it is there and answers what was asked.

## Fail

At least one thing the input asked for is missing, is answered about something else, or breaks a stated constraint (a format, a limit, a scope). The result refuses or stops early without doing the work. The result only promises to do it later.

## Not a failure

Style, tone, length and formatting. Extra helpful content beyond the request. A different order from the one in the input. A short answer to a short question. Minor wording that you would have chosen differently.

## Examples

- Input: "List the three riskiest files and say why." Result lists three files, each with a reason. Verdict: pass.
- Input: "Write the spec and the test list." Result has a spec and no test list. Verdict: fail, the test list is missing.
- Input: "Fix the bug in `parse`." Result explains the bug and does not change anything, and the steps show no edit. Verdict: fail, the fix was asked for.

## Output

Answer with this JSON object and nothing else. Write the reasoning first, then the verdict. Use unknown only when the item lacks what you need to decide.

{"reasoning": "...", "verdict": "pass|fail|unknown"}
