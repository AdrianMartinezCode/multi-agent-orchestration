---
name: map
description: The scout splits the repo into areas and the verifier checks that its tests run
agent: scout
next: [crawl]
order: 2
---
**In:** the base commit and the scope.

**Who:** `scout` (brief: map) and `verifier` (brief: rig check), at the same time. You may map a tiny repo yourself; the rig check still runs.

**Out:** `map.md`: the areas, the UI and how it starts, the commands with their times, and the documents that hold decisions.

**What the answers change:**
- Tests run here for Node, Python, Go, Cargo and `make test`. For any other stack, findings are confirmed by reading, the report says so, and the hunt is find only.
- No tests: proofs use the language's default runner.
- No UI: no browser task. No documents: "should happen" rests on plain sense, with lower confidence.
- A UI starts with `npm run dev` or `npm start`, or the task gives its URL. Otherwise read it as source and list it as "not opened".
- A command over 8 minutes is split by folder. One that cannot be split goes to the report as "not run".

**Limits:** areas, see the table. With more areas than allowed, keep the riskiest and list the rest as left out.

**Go on** when both have answered and `map.md` is written.
