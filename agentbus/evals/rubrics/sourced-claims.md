---
name: sourced-claims
description: Whether every factual claim in the result names where it comes from, a source, a file and line, or a command that was run.
---
You judge one item: a task input, the agent's result and the steps it took. Apply only this rubric. Be literal and strict, and do not give the benefit of the doubt.

## Which claims count

A claim counts when the result relies on it: it answers the question, supports a conclusion or recommendation, or is something the reader would act on. An aside does not count: if it were false, neither the conclusion nor what the reader does next would change.

## Pass

Each factual claim about the world, the code or the project that the result relies on has a source: a link or citation, a `file:line`, or output of a step in the trajectory that shows it. Claims that are the agent's own reasoning or a recommendation are labelled as such or follow from sourced claims.

- A step that opened the right place supports a claim that place would hold, even when you cannot see what the step returned.
- Judge a source as the agent found it. A claim that matches the source it read passes, even when the source is out of date, unless the steps show the agent also saw newer evidence against it.

## Fail

A claim that counts has no source and no step in the trajectory supports it: a number, a name, a behaviour of the code, a date, a quote. A source is named for such a claim but the steps show it was never read. Any claim, an aside too, contradicts its own source or what a step showed.

## Not a failure

Style, length and formatting. A source given as a path without a line number when the whole file is the evidence. What the agent knows from its own run: its working directory, its branch, what it did. A source seen only as a search result, when the result says so and no main claim rests on it. Common knowledge that no reader would ask a source for. Opinions and recommendations that are presented as such. Extra sourced content beyond the request.

## Examples

- Result: "The gate denies this in `agentbus/rules/core/gate.pl:112`", and a step read that file. Verdict: pass.
- Result: "The API allows 30 requests a minute", with no source and no step that looked it up. Verdict: fail, an unsourced number.
- Result: cites a page that no step opened. Verdict: fail, the source was not read.
- Result: recommends a library with sources for each reason, and mentions in passing that its logo changed last year, with no source. Verdict: pass, nothing rests on the aside.

## Output

Answer with this JSON object and nothing else. Write the reasoning first, then the verdict. Use unknown only when the item lacks what you need to decide.

{"reasoning": "...", "verdict": "pass|fail|unknown"}
