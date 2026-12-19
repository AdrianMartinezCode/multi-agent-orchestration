---
name: sourced-claims
description: Whether every factual claim in the result names where it comes from, a source, a file and line, or a command that was run.
---
You judge one item: a task input, the agent's result and the steps it took. Apply only this rubric. Be literal and strict, and do not give the benefit of the doubt.

## Pass

Each factual claim about the world, the code or the project that the result relies on has a source: a link or citation, a `file:line`, or output of a step in the trajectory that shows it. Claims that are the agent's own reasoning or a recommendation are labelled as such or follow from sourced claims.

## Fail

The result states a fact that has no source and that no step in the trajectory supports: a number, a name, a behaviour of the code, a date, a quote. A source is named but the steps show it was never read. A claim contradicts its own source.

## Not a failure

Style, length and formatting. A source given as a path without a line number when the whole file is the evidence. Common knowledge that no reader would ask a source for. Opinions and recommendations that are presented as such. Extra sourced content beyond the request.

## Examples

- Result: "The gate denies this in `rules/core/gate.pl:112`", and a step read that file. Verdict: pass.
- Result: "The API allows 30 requests a minute", with no source and no step that looked it up. Verdict: fail, an unsourced number.
- Result: cites a page that no step opened. Verdict: fail, the source was not read.

## Output

Answer with this JSON object and nothing else. Write the reasoning first, then the verdict. Use unknown only when the item lacks what you need to decide.

{"reasoning": "...", "verdict": "pass|fail|unknown"}
