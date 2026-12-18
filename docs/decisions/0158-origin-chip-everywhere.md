# 0158. The origin chip in every view, found from the plugins listing

- Status: accepted
- Date: 2026-12-18

## Context

[0156](0156-plugin-origin-on-the-page.md) put the origin chip on cards, task rows, thread rows, the thread header and the details panel, and left Metrics, Memory, Gate traces, the Workflows list and the task tree's child rows for later. Those views know an agent only by its id: a metrics row's `key`, a memory topic's `agent`, an audit row's `agent`, a run's `agent`. Plugin agents' notes did not reach `GET /api/memory` at all, because the overview read core's agents folder only.

## Decision

1. **One lookup for an id.** `pluginOfId(id, plugins)` in `web/src/plugins.ts` names the plugin whose listing on `GET /api/plugins` holds the id (its `agents` or `codeOff`), else the one whose `<plugin>.` prefix the id carries; core's ids are bare ([0154](0154-project-plugins.md), decision 4). The prefix fallback keeps the chip on history (turns, decisions, notes) of an agent whose plugin is now off. `AgentOrigin({ id })` is the origin chip over that lookup, so these views need no agent list passed down.
2. **Where it shows.** After the agent's name in the Metrics per-agent table and failures, the Memory list (by agent), an agent's memory page and each agent card on a project's memory page, the Gate decisions table and a decision's header, the task tree's runs and child tasks, and the task panel's header.
3. **`plugin` on workflows.** `GET /api/workflows` rows and `GET /api/workflows/:name` carry `plugin` for a plugin's workflow (`<plugin>.<folder>`), taken from the name as `GET /api/teams` does for teams; absent for core's. The Workflows list and the workflow header show the chip from it.
4. **Plugin agents' notes in the overview.** `GET /api/memory` and `pnpm cli memory --projects` list the loaded plugins' agents too, under their qualified ids, so the Memory view shows their notes.
5. **Demo.** `pnpm sandbox:demo` gives `audio.mixer` a role note and a gate decision, so every view above has a plugin row to show.

## Consequences

Every view that names an agent marks a plugin's. The Tasks list at phone width no longer overlaps: its rows kept the default `flex-shrink: 1` inside the scrolling column and shrank until the request line had no height; they now keep their height (older than plugins, found in the E5 page check). The store golden was re-recorded for the demo's added decision.
