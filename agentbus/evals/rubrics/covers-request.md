---
name: covers-request
description: Whether the result answers every part of what the task asked, with nothing asked left out.
---
You judge one item: a task input, the agent's result and the steps it took. Apply only this rubric. Be literal and strict, and do not give the benefit of the doubt.

## Pass

The result addresses every distinct thing the input asked for: each question answered, each deliverable present, each stated constraint respected. A part may be short, as long as it is there and answers what was asked.

- A question answered with "this could not be found out" is answered when the steps show that the agent looked.
- A deliverable the input asked for as a file is present when the result names the file and a step wrote it. That you cannot see its text is no reason to fail it.
- A part the result neither gives nor mentions is missing, even when a file it names might hold it. A part the result says is in a file it wrote is present.

## Fail

At least one thing the input asked for is missing, is answered about something else, or breaks a constraint the input states (a limit, a scope, a format such as a table, JSON or `file:line` for each entry). When the input asks for a detail for each of several items, an item without it is a missing part if the reader needs the detail to use that item. A path without a line is enough when the whole file is the answer. The result refuses or stops early without doing the work. The result only promises to do it later. A missing part fails whatever the reason, also when the result says openly that it is missing or a permission was denied: this rubric asks only whether it is there.

## Not a failure

Style, tone, length and layout that the input said nothing about. Instructions on how to prepare or work (read this first, use this tool), which are not parts of the result. Extra helpful content beyond the request. A different order from the one in the input. A short answer to a short question. Minor wording that you would have chosen differently.

## Examples

- Input: "List the three riskiest files and say why." Result lists three files, each with a reason. Verdict: pass.
- Input: "Write the spec and the test list." Result has a spec and no test list. Verdict: fail, the test list is missing.
- Input: "Fix the bug in `parse`." Result explains the bug and does not change anything, and the steps show no edit. Verdict: fail, the fix was asked for.
- Input: "List the modules with `file:line` for each." Result lists four modules, all with only a file name. Verdict: fail, a stated format is broken.

## Output

Answer with this JSON object and nothing else. Write the reasoning first, then the verdict. Use unknown only when the item lacks what you need to decide.

{"reasoning": "...", "verdict": "pass|fail|unknown"}
