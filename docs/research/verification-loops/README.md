# Verification loops research

Question: how are verification loops built (generator-verifier, Reflexion, LLM-as-judge, test-driven loops), how do they stop (pass, iteration cap, no progress, budget, escalation), what does the verifier get, how is reward hacking kept out, and how do tools show the loop to an operator? For the `verification-loop` workflow kind ([ADR 0119](../../decisions/0119-verification-loop-workflows.md)).

- [report.md](report.md): web research (researcher task `t_d7a0b076`, $1.97, 88 claims checked, 91% supported on the first pass), with [sources.md](sources.md).

Main points, and what the kind takes from each:

- **Every system pairs a verdict signal with a hard cap.** Aider stops after 3 fix attempts, CrewAI retries a guardrail 3 times; at the cap Aider hands control back to the user. → `max_iterations` defaults to 3 (cap 5) and `on_exhausted` defaults to `escalate`.
- **Executable checks beat self-judgment.** Models struggle to correct themselves without outside feedback (Huang 2023, Kamoi 2024); tool-grounded methods (CRITIC) are the positive results. → a verifier says `check: executable` (run the commands, judge by exit code) or `check: model` (judge what can't be run), and `verify-change` has one of each.
- **The verifier works in a fresh context** (Claude Code's `/code-review` subagent, ADK `include_contents='none'`). → a verifier is never the maker's agent, and the router tells the lead to give it the artifact and criteria, not the maker's reasoning.
- **"A reviewer asked to find problems will always find something."** → findings carry a severity; only `blocking` ones fail a pass and go back to the maker.
- **No progress is a stop.** OpenHands' StuckDetector flags repeated actions; the report's inference for findings: the same finding set twice in a row → stop.
- **Prompts do not stop reward hacking** (METR: 70–80% hacking with "do not cheat" on one task; OpenAI: `conftest.py` skipping every test). → `protected_paths`, the verdict skill treating a weakened test as blocking, the verifier read-only. Enforcing protected paths in the gate is left open.
- **No tool shows iterations, per-iteration verdicts or a diff of findings.** → the page draws them: `2/3`, verdict chips per verifier, blocking findings new / fixed / still there per iteration, and the outcome.
