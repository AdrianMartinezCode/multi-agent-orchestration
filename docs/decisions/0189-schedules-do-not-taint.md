# 0189. A schedule does not taint its thread

- Status: accepted
- Date: 2026-12-26
- Amends: [0038](0038-outside-events.md) (a schedule's sender and framing), [0039](0039-tainted-threads.md) (what taints a thread)

## Context

Schedules and webhooks both sent from `source:<name>`, so a scheduled run was tainted and asked the human before each command, edit and task. The weekly eval review stopped at its first task. A webhook's body is written by an outsider. A schedule's body is a fixed string in a file the human controls: `config/events.json`, `agents/<id>/events.json`, or the `events.json` of a plugin pinned by the human's trust.

## Decision

- A schedule sends from `schedule:<name>` with `kind: "tell"`. It is not framed as untrusted data.
- Only `source:*`, which only webhooks write, taints a thread. The gate rules do not change.
- This holds for every schedule, those of trusted plugins included.

Rejected:
- `"trusted": true` per schedule: it sits in the same file as the body, so it stops nobody who can change the body.
- Exempting `source:<name>` when a schedule has that name: a webhook may have the same name.
- A `trusted` column on messages: a migration for what the sender already says.

## Consequences

- Scheduled runs work unattended. Denials and rules that always ask are unchanged.
- The asks were also a brake. A scheduled run that reads hostile text (a trace, a report, a web page) can now act on it within the agent's own permissions, as a human-started run can.
- Whoever gets a schedule merged and applied gets an unattended run. Review `events.json` changes like `agent.md` changes.
- Threads stored before this change keep `source:` and stay tainted.
