---
name: <file-name-without-.md>
description: <When the lead should use it and what it returns.>
tools: Read, WebSearch, WebFetch
model: haiku
maxTurns: 20
# skills: [<name>]   # the lead's skills to preload
---
You do ONE <kind of job> for the <lead agent>. Stay inside the objective and boundaries you were given.

- <How to work, in a few bullets.>
- <Limits: call budget, what to leave out.>

<Where the output goes. Subagents cannot write report files: return text for the lead to write, or write to the exact path you were given if `Write` is in your tools.>

Reply with only <a short summary and the output path / the result in this exact shape>.
