# 0085. An agent's own events, and what `shared/` means

- Status: accepted
- Date: 2026-12-08

## Context

Phase 5 of [docs/research/agent-packages](../research/agent-packages/README.md): per-agent events and a `shared/` folder. Webhooks and schedules live in one file, `config/events.json` ([0038](0038-outside-events.md)), each naming the agent it wakes with `to`. An agent that exists to answer a webhook or a schedule then has half its definition outside its folder. The architecture also listed `shared/` for common skills, tools, knowledge, rules and prompts that an agent's own copy overrides.

## Decision

- **`agents/<id>/events.json`**, same shape as `config/events.json` (`webhooks`, `schedules`) without `to`: every entry wakes this agent, and a `to` in it is an error. JSON, not the `events.yaml` the target layout named, so one parser and one format serve both files.
- **Names are scoped by the agent**: entry `ci` in `agents/debugger/events.json` is the source `debugger.ci`, so its webhook is `POST /hooks/debugger.ci` and its messages come from `source:debugger.ci` (tainted like any outside event, [0039](0039-tainted-threads.md)). Two agents cannot clash, and a global name never has a dot. Secrets still come from the environment (`secretEnv`), never from the file.
- **Loaded at startup** together with `config/events.json`, like it: a bad entry is reported and skipped, the rest load; edits apply on restart. A folder without `agent.md` is not read.
- **`shared/` is not a loader feature.** What it was meant to share already has a home: code is shared by importing it from `agent.ts` (a `shared/` folder at the project root, next to `agents/`, holds such modules; they reload on restart like any module `agent.ts` imports); rules every agent follows are `rules/*.pl`, and an agent's own `rules/*.pl` can only tighten them ([0083](0083-agent-rules-restrict-only.md)); knowledge is files an agent reads. Shared skills, the one part that would need loader work (a second local plugin and gate facts), wait until two agents need the same skill. Do not put `shared/` under `agents/`: a subfolder there with a `rules/` folder is treated as an agent's rules.

## Consequences

- An agent driven by outside events is defined entirely in its folder.
- Webhook URLs for per-agent events contain the agent id; moving an entry from `config/events.json` into a folder changes its URL and its schedule's stored last run (the name changed), so it may fire once more.
- The agent-packages proposal is complete except shared skills.
