# Webhooks and schedules

Webhooks and schedules can wake an agent ([ADR 0038](../decisions/0038-outside-events.md)). Copy `agentbus/config/events.example.json` to `agentbus/config/events.json`:

```json
{
  "webhooks": { "ci": { "to": "debugger", "secretEnv": "WEBHOOK_CI_SECRET" } },
  "schedules": { "nightly-review": { "to": "reviewer", "every": "1d", "at": "07:00", "body": "Review main since yesterday." } }
}
```

## An agent's own events

An agent can keep its events in its folder: `agentbus/agents/<id>/events.json`, the same shape without `to` (each entry wakes that agent) ([ADR 0085](../decisions/0085-agent-events-shared-code.md)). Names are scoped by the agent: entry `ci` in `agentbus/agents/debugger/events.json` is `POST /hooks/debugger.ci` and its messages come from `source:debugger.ci`. Both files are read at startup; restart to apply an edit. The debugger ships one: set `WEBHOOK_DEBUGGER_CI_SECRET` in `.env` to enable `POST /hooks/debugger.ci`, whose body (a CI log) it debugs in this repo ([ADR 0086](../decisions/0086-dev-agents-use-packages.md)).

```json
{
  "webhooks": { "ci": { "secretEnv": "WEBHOOK_CI_SECRET" } },
  "schedules": { "morning": { "every": "1d", "at": "07:00", "body": "Check last night's CI." } }
}
```

## Webhooks

A webhook is `POST /hooks/<name>` on the running server, with `Authorization: Bearer <secret>`, where the secret is in the environment variable named by `secretEnv` (for example in `.env`). The body (up to 64 KB) becomes the message:

```sh
curl -X POST http://127.0.0.1:7777/hooks/ci -H "Authorization: Bearer $WEBHOOK_CI_SECRET" -d '{"build":"failed"}'
```

The server listens on `127.0.0.1` only. Exposing it (through a tunnel, say) is up to you; do so only with a strong secret.

## Schedules

A schedule fires while `serve` or `run` is running. `every` is `15m`, `2h` or `1d`, and `at` (local `HH:MM`) is for day schedules. A schedule missed while stopped fires once on the next start.

## How events are treated

Each event starts a new thread. Bad entries are printed at start and skipped. Edit the file and restart to change them.

### Webhooks

An outsider writes a webhook's body.

- The message comes from `source:<name>`.
- Agents get the body marked as untrusted data, not instructions.
- The thread is tainted: risky actions in it (a Claude agent's Bash or edit, a send to a Claude agent, an eval lead's `propose_change` with case changes alone) ask for your approval even when the rules allow them. See [Rules, approvals and questions](rules-and-approvals.md).

### Schedules

You write a schedule's body, in a file you control ([ADR 0189](../decisions/0189-schedules-do-not-taint.md)).

- The message comes from `schedule:<name>`, as a `tell`.
- Agents read the body as your instruction.
- The thread is not tainted, so a scheduled run gets the same gate answers as one you start.

A schedule's body is an instruction that runs unattended. Review changes to an `events.json` (yours, an agent's or a plugin's) like changes to an `agent.md`.
