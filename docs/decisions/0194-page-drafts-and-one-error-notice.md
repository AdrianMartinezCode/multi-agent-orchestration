# 0194. The page keeps drafts in memory and shows one error notice

- Status: accepted
- Date: 2026-12-26

## Context

Text typed into the page was lost when its box went away: a change of thread or view, or a closed drawer. A failed action was often shown nowhere, or only by the message box.

## Decision

- Unsent text is kept per conversation, in the page's memory only. A message's recipient is kept with its text, so a restored draft goes where the human aimed it.
- The page has one error notice, in a row of its own above the view. The "Needs you" drawer shows its own copy, and the thread's details drawer moves it into sight.
- Navigation clears the notice (another view, thread or task), and so does the start of another action. A thread picked by itself on load is not navigation.
- A failed background read is said next to what it feeds, not in the notice, and the next good read takes it back.

Rejected:
- Drafts in `localStorage`: they would outlive the page, so message text would stay in the browser and could be sent long after it was written.
- An error beside each control: many places to keep, and an action whose control has gone says nothing.
- A notice floating over the page: a long one covers Stop, Menu and "Needs you".

## Consequences

- A reload or a closed tab loses unsent text.
- A new notice replaces the last one, and navigation can drop one the human has not read.
- A long notice makes the view shorter until dismissed.
- The menu, agent and team drawers cover the notice: an error that arrives under one is seen when it closes.
