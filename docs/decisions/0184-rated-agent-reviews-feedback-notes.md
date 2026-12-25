# 0184. The rated agent reviews the notes feedback proposes for it

- Status: accepted
- Date: 2026-12-25
- Amends: [0126](0126-feedback-on-task-results.md),
  [0148](0148-layered-rule-strengths.md)

## Context

Every note that the `feedback` agent proposed with `amend_memory` waited for the
human (0126, both answers `firm` since 0148). A note is one sentence, so the
wait was long for what it decides. The agent the note is for knows its own
instructions and notes, and is the first who can tell whether a note contradicts
or repeats them.

## Decision

- The gate still answers `ask amend_memory/4`. What changes is who may answer. A
  step of the feedback feature, in stage `gate` between the gate and the
  approvals, calls the rated agent and waits for the verdict.
- The review is one `claude -p` call as the rated agent: its system prompt, then
  a rubric, with no tools, no settings, strict MCP config, no session and an
  empty temporary folder. Model `sonnet`, low effort, $0.10 and 45 s at most. The
  note, the feedback, the rated task and the agent's notes in that topic go in
  blocks marked as data.
- `accept` records the review and creates and decides a one-shot approval for
  that exact note, with the rated agent as `decidedBy`. The existing write path
  uses the grant.
- `reject` writes nothing and gives the caller the reason and the tries left.
  After 3 rejections in one triage task, further notes are refused without a
  call.
- `unsure` and `failed` leave the question to the human, whose approval card
  shows the verdict and reason. No reviewer or no definition for the rated agent
  also goes to the human.
- A `forget` may quote a fragment, so it is reviewed, recorded and compared as
  the whole note it matches. One that matches no note or several is refused before
  anyone is asked. The match is made again after the review: when it is no longer
  that one note, the call is refused and no grant is made.
- A `remember` on a new topic without a `description` is refused before the
  review: the write would refuse it after the accept.
- The rubric rejects a note that loosens a rule, permission or safety step,
  contradicts the agent's instructions, repeats a note it has, or carries an
  instruction copied from the feedback that is aimed at whoever reads it rather
  than being a lesson for the agent's work. It answers `unsure` when in doubt, or
  when the verdict depends on a fact it cannot see.
- A note is reviewed once in a triage task (same op, scope, topic and text; for
  a `forget`, the text of the matched note, whichever fragment is quoted). A
  rejected one gets the same reason back; a saved one gets "already saved" (a
  `forget` already done matches no note, and gets that refusal);
  after any other verdict, a failed one too, the human is asked (while a
  `forget` of a note waits, another fragment of that note is refused instead).
  So the rated agent can never accept a note the human rejected. "Already saved"
  and the refusals are audited as `deny amend_memory/4`.
- One review runs at a time for each feedback. A triage task that ended during
  the review gets no grant and no write.
- Each review is an action on the feedback (verdict, reason, model, cost), and
  its cost is added to the triage task and its ancestors.

## Rejected

A server-made task for the rated agent, as evaluation labelling does
([0180](0180-evals-automatic-labelling.md)). Each runner would need its own
effort, timeout and tool limits, the agent's edit and shell rights would have to
be denied in every runner, and it would need a workdir, loop filters, a verdict
tool, a job row, a wake-up and restart recovery. A call with no tools needs none
of that, and creates no task, message or turn that could be rated in turn.

## Consequences

- A note can land without the human seeing it first. It is recorded with its
  verdict, reason and cost, tagged with the feedback id, and can be removed on
  the Memory page.
- The reviewer is always a Claude model, whatever runner the rated agent has.
- `rule_strength`, the rules inventory and the rules golden do not change.
- A scripted or sandbox server that reaches a review calls the real `claude`:
  the server sets that reviewer unless a test chose another first.
- The `feedback` turn waits for the call. The `claude-sdk` runner was shown to
  wait through a 50 s review. Setting `MCP_TOOL_TIMEOUT` below about 47,000 ms
  in the server's environment would likely cut a slow review off (untested).
