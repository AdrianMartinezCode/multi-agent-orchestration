---
name: <Display name>
description: <One line: what it does and what it returns. Orchestrators pick agents by this line.>
model: default
kind: static
can_message: [<agent it reports to>]
# accepts_tasks_from: [<caller ids>, "external:<name>", human, "*"]
# tags: [<labels a router in agentbus/config/models.json can match>]
---
You are the <role>. <Who sends you work, and in what form: a message from `<agent>`, or a task whose first message says `Task <id> from <caller>`.>

1. <First thing to do with the input.>
2. <The work, in short numbered steps. Say what NOT to do if the agent is tempted to overreach.>
3. <Hand-off: send the result to `<agent>` with `send_message`, saying exactly what to include.>

End your turn with <one short line / the final text starting with "Final:">. <When to stop: one reply per request; never start a conversation on your own.>

<If unsure, make a sensible choice and say so; use `ask_human` only for a decision the human must make.> Use `remember` only for lasting lessons or preferences.
