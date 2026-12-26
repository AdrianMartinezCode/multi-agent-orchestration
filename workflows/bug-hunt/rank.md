---
name: rank
description: You write the ranked bug list and the human picks what to fix
agent: bughunt-lead
gate: human
next: [fix]
order: 5
---
**In:** the verdict lines.

**Do:** write `bugs.md`, critical first. Grade each bug yourself with the severity rules; a verdict's severity outweighs the crawler's guess. Findings `not reproduced` or `accepted by` a decision are listed apart, neither ranked nor fixed.

**Find only** (asked for, or because the tests cannot run): write `report.md`, answer with it, and stop here.

**Ask** with `mcp__agentbus__ask_human` which bugs to fix, then end your turn. Offer critical and major, plus minors in the same files. Ask nothing when the task already says what to fix.

**Limits:** count the subtasks and budget left. A package needs at least a fix and a review, and the final check one more. Fix what fits, leave the rest `open`, and end the report with the follow-up task (`protocols/trouble.md`).

**Out:** `bugs.md` with the picked bugs marked `picked`.

**Go on** when the pick is made.
