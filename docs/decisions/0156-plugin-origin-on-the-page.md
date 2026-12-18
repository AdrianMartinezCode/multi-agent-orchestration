# 0156. The page marks what comes from a plugin with one origin chip and a band per plugin

- Status: accepted
- Date: 2026-12-18

## Context

[0154](0154-project-plugins.md) lets a server load agents from outside repos. On the page a plugin's "Reviewer" looked the same as this project's, the Agents tab had one level of grouping, and a plugin that was broken, off or had untrusted code showed nowhere.

## Decision

1. **One mark, the origin chip.** A plug glyph and the plugin id on a violet tint (`--origin`, `--origin-soft`), right after an agent's name or id on cards, task rows, thread rows, the thread header and the details panel. Core's agents get none, so no chip means this project. The full id stays in the text; the title says `From plugin <id> · <path>`.
2. **A band per plugin on the Agents tab.** Core's teams stay first and unchanged. Each plugin follows as a section with a violet left rule, a head (chip, manifest name, version and agent count, state word, repo path), notices, and its own teams and "No team". A second index line, "From plugins ·", jumps to each band.
3. **Plugin state is a word, in this order:** broken, N errors, off, code off, loaded. A code agent whose code is not trusted is shown as a grey "code off" card and named in a warn notice with the `pnpm cli plugins trust <id>` command; the page never trusts, enables or removes a plugin (0154, decision 9).
4. **`codeOff` on `GET /api/plugins`.** The ids of a plugin's code agents that do not run because trust is `none` or `stale`; trust alone cannot say, because a plugin of markdown agents needs none. It is read from the load errors the loader already raises for untrusted code, so the plugins adapters are untouched. Those errors stay in `errors` (the CLI shows them), and the page leaves them to the code-off notice.
5. **`plugin` on the listings.** `GET /api/agents` lists each loaded plugin's agents (a plugin agent that fails to load is an error card with its `plugin`), and `GET /api/teams` lists plugin teams with `plugin`. Both are absent for core.
6. **Live.** The page reads `/api/plugins` with agents and teams and reads all three again on `plugins_changed`, so a CLI `plugins disable` or `enable` shows without a reload.
7. **Demo.** `pnpm sandbox:demo` writes the sandbox's own `plugins.json` with three fixture plugins under `test/fixtures/plugins/` (`audio` loaded, `video` with untrusted code, `broken` with an agent error), by relative path.

## Consequences

The "To" select names a plugin's groups `<plugin> · <team>`. Chips in Metrics, Memory, Gate traces and the Workflows list, and in the task tree's child rows, are not done yet.
