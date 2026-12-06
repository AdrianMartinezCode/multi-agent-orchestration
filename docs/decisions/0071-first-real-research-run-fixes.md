# 0071. After the first real research run: outside callers show in threads, the checker returns text

- Status: accepted
- Date: 2026-12-06

## Context

The human ran the first real research task from a Claude Code terminal (`external:term`, task `t_38f2cbd4`, $0.65). It completed with one `research-worker` and a `citation-checker`, and the terminal followed it. Three things went wrong:

- The task's thread on the page read "Nothing here yet": the main chat ([0044](0044-conversation-view.md)) shows conversations started by the human or a `source:`, and an `external:` caller is neither. Its title read `Task t38f2cbd4 from external:term:`: the task header, with the underscore taken as markdown.
- The `citation-checker` could not write `report.md`. The block came from Claude Code before our gate's hook ran: it does not let subagents write report files and asks them to return findings as text. The researcher wrote the citations itself, then saved a memory that also, wrongly, said WebFetch was unavailable to it.
- A subagent's summary (its whole final message) filled the Tasks view.

## Decision

- **Outside callers count as outside.** `external:<name>` joins `human` and `source:<name>` on the page: a task's first message shows in its thread with the agent's turns, as a conversation the human started does.
- **Task threads are titled by their input**, without the `Task <id> from <caller>:` header. Page titles keep underscores inside words (`t_42`, `snake_case`).
- **The `citation-checker` returns the cited report as text** (`Read`, `WebFetch`, no `Write`): one line of counts, `---`, then the report. The researcher writes it to `report.md` unchanged. This amends [0069](0069-agent-owned-subagents-researcher.md). `research-worker` keeps writing `findings/<n>.md`, which Claude Code allowed.
- **Long subagent summaries fold** in the Tasks view to their first 200 characters, expandable.
- The researcher's memory note was replaced with an accurate one.

## Consequences

- Tasks from terminals read like any other thread on the page.
- The checker's whole report passes through the lead's context once more; reports are short enough for that.
