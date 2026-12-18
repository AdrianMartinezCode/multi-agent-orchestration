# 0159. A Plugins tab: every plugin, its state, what it brings and the command for each change

- Status: accepted
- Date: 2026-12-18

## Context

[0156](0156-plugin-origin-on-the-page.md) showed plugins as bands far down the Agents tab. An evaluation of that page found: no nav entry (and, with no plugin registered, nothing says plugins exist); a broken plugin with three names and one fix; trust and enabled folded into one state word, so `video` looked off while its Editor ran; skills and `rules:` entries never shown; no URL per plugin; commands wrapping mid-phrase. The `ui` team designed a tab in the list-and-detail shape of Workflows ([0112](0112-page-routes-in-the-url.md)).

## Decision

1. **A Plugins tab** after Agents, at `/plugins` and `/plugins/<registered id>` (always the registered id, never the manifest's). The list (search over id, name and path; plugins to fix first, then by id) answers "which plugins, which need me?". A plugin's page shows its state notices, a Facts table, a "What it brings" grid (agents, teams, workflows, shared skills, rules) and one remove line. On a wide screen the first plugin opens at once, without a history entry. It reads the same listing as the rest of the page, so it is live through `plugins_changed`.
2. **Read-only.** Each command sits as text next to the fact it changes (Loading: disable or enable; Trust: trust or untrust) in a shared `.cmd` box: one line, a click selects it all, a long one scrolls inside. No button registers, trusts, enables, disables or removes ([0154](0154-project-plugins.md), decision 9).
3. **The nav count is `N to fix`, the needs-you pill is unchanged.** `N to fix` (warn colour) counts plugins that are broken, have errors or have code off; a plugin turned off does not count; with none to fix the count is the total. A plugin to fix is not something the human must answer now, so "N need you" keeps counting questions, approvals and tasks only.
4. **Loading and Trust are separate facts**, and "code off" is said once, in the notice, naming the agents that are off and the agents that run. An id mismatch (the manifest's id is not the registered one) says so in plain words and offers both fixes: set `id:` in `plugin.md`, or remove and add again.
5. **`OriginChip` takes an opt-in `link`.** It renders a link to `/plugins/<id>` titled `Open plugin <id> · <path>`. The default stays a span, so chips on other tabs, and the index buttons of the Agents tab (a link does not belong inside a button), are unchanged. `link` is passed on the Agents tab (band heads and cards) and in the agent drawer's "From plugin" line.
6. **The Agents tab's "From plugins ·" index** shows a dot and the state word, as the tab does, instead of grey text. Notices there gain the same id fix and `.cmd` commands.
7. **`GET /api/plugins` adds** `teams`, `workflows` and `skills` (full ids: `audio.dev`, `audio.change`, `shared:audio.eq`), `rules` (`{ rule, strength }` from `plugin.md`) and `manifestId` (the manifest's id, only when it differs from the registered one). The server also serves `/plugins` as a page route. A plugin's page builds its Workflows group from the `plugin` field that [0158](0158-origin-chip-everywhere.md) added to `GET /api/workflows`, and falls back to the listing's `workflows` until that list loads.

## Consequences

An agent that failed to load is named on the page from its error's file under the manifest's id (`broken.overseer`), because the loader names no agent that failed. Teams link to the Agents tab, which has no address for a team. Skills and rules are listed, not linked: there is no view for them. A copy button for commands is left for later; `user-select: all` is the stand-in.
