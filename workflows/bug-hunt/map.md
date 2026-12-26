---
name: map
description: The scout splits the repo into areas and the verifier checks that its tests run
agent: scout
next: [crawl]
order: 2
---
**In:** the base commit and the scope.

**Who:** `scout` (brief: map) and `verifier` (brief: rig check), at the same time. You may map a tiny repo yourself; the rig check still runs.

**Out:** `map.md`: the areas, the UI and how it starts, the commands with their times, whether the tests run, those that already fail, and the documents that hold decisions.

**What the answers change.** Read the rig check by whether the test command ran to the end, not by its overall verdict:
- Tests run: the hunt goes on as asked.
- Tests cannot run (a package is missing that no one here can install, or the stack is not Node, Python, Go, Cargo or `make test`): confirm by reading, find only, and the report says so.
- Some tests already fail: list them in `map.md`. The list goes into the fix, review, repair, repair check and final check briefs, and such a failure does not count against a repair.
- Nothing to install is not a failure. A repo with no tests is not one either: proofs use the language's default runner.
- No UI: no browser task. No documents: "should happen" rests on plain sense, with lower confidence.
- A UI starts with `npm run dev` or `npm start`, or the task gives its URL. Otherwise read it as source and list it as "not opened".
- A command over 8 minutes is split by folder. One that cannot be split goes to the report as "not run".

**Limits:** areas, see the table. With more areas than allowed, keep the riskiest and list the rest as left out.

**Go on** when both have answered and `map.md` is written.
