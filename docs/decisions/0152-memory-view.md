# 0152. A Memory view: what agents and Claude Code know about a repo

- Status: accepted
- Date: 2026-12-17

## Context

User feedback: "see more clearly the notes per project and per project/agent, and my Claude Code notes next to them." The page only showed memory inside one agent's drawer ([0125](0125-scoped-agent-memory.md)): nothing answered "what do my agents know about repo X?", the human's Claude Code notes were not shown anywhere, and the drawer was hard to read (topic rows had no marker, the `always` chip was unexplained, a fork's title was its hash key). The `ux-evaluator` report (t_23534366) and the `ui-designer`'s design (t_4564e86b, approved) led here. The data is `GET /api/memory` ([0151](../research/agent-memory/claude-interplay.md), built by task t_423a8288).

## Decision

- A **Memory** section in the nav, between Agents and Metrics, with the count of every note (`"31 notes"`), built on the Tasks list and detail layout (`ListDetail`).
- The address holds the state, on the Metrics model: `/memory` (By project), `/memory?by=agent`, `/memory?project=<key>`, `/memory?agent=<id>` (implies By agent), and `&q=<text>` for the filter. Typing replaces the history entry; picking pushes one. An unknown key or id shows "Not found", never another repo.
- **By project**: one white card per agent that has notes for the repo, then a separate dashed, sunk "Claude Code (your notes)" card with a `read-only` chip, so ownership reads before the topics do. A repo's title is the last folder of its path; a key with a hash suffix is a `fork` chip and appears only in the URL and a `title` attribute. **By agent**: role notes, then one card per project.
- One topic row, `MemoryTopic`, a `<details>` with a CSS chevron, a one-line preview, the count and the date. The agent drawer uses it too, keeps its Memory section as a white card and links to `/memory?agent=<id>`.
- The filter matches topic names, descriptions and note text (and the Claude title, hook and body), opens the matching topics and wraps matches in `<mark>`.
- Read-only. Editing, deleting and the "opt this repo in" control are not part of this view.
- No new tokens; the "always loaded" chip is filled (`--accent-soft`), the identity chips stay outlined.
- Until `src/contract/` has the real types of `GET /api/memory`, `web/src/memory-types.ts` restates the contract as described in the task. Replace it with a re-export from `wire.ts` when they land.

## Alternatives considered

- **One long page grouped by repo, every agent expanded** (like the Agents board). It scans well with four repos, but not with the documented limits of 40 topics × 30 notes per agent, and no selection reaches the URL.
- **Drop the drawer's Memory section** for the new view. The drawer is where a human looks first when an agent surprises them, so it stays and links.

## Consequences

- The page fetches `/api/memory` on the same live cadence as workflows; each refresh reads the memory folders and the Claude config on the server.
- Until ADR 0151's types are merged, a change in their field names breaks only `memory-types.ts` and the helpers in `web/src/memory-view.ts`.
- Per-note dates do not exist (notes are plain strings), so a row's date is its topic's file date. Note counts on the Agents board and the sort in the URL are left for later.
