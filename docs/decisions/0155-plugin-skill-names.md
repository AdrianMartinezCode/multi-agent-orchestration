# 0155. A plugin's skills are copied to a folder named for the skill name, and symlinks in plugin code are a load error

- Status: accepted
- Date: 2026-12-18

## Context

[0154](0154-project-plugins.md) decision 11 names a plugin's shared skill `shared:<plugin>.<name>`, and the prompt and the gate's `own_skill/2` used that name. Claude Code names a skill `<plugin name>:<skill>`, and takes a local plugin's name from its folder ([0078](0078-agent-skills.md), [0127](0127-shared-skills-architecture-fit.md)). Nothing had checked that the two agree.

## Live check

One `query()` of the Agent SDK (model `haiku`, `settingSources: []`, `maxTurns: 1`, cost $0.0034), the repo's `shared/` and two plugin folders `…/audio/.agentbus/shared` and `…/video/.agentbus/shared`, each with `skills/eq`, loaded as local plugins with no `skills` filter. The init message listed:

```
skills:  … shared:architecture-fit, shared:architecture-guardrails, shared:follow-conventions,
           shared:incremental-restructure, shared:test-driven-development,
           shared:verification-before-completion, shared:eq, …   (one `shared:eq`, no `audio` or `video` skill)
plugins: shared (repo/shared), shared (audio/.agentbus/shared), shared (video/.agentbus/shared)
```

All three folders are plugin `shared`, and the same-named `eq` skills collapse into one `shared:eq`. A plugin agent's `shared:audio.eq` would never reach Claude under that name, and a plugin's `eq` would stand in for core's. The gate expected `shared:audio.eq`, which Claude never reports. The own skills of a plugin agent had the same fault: its folder is `agents/mixer`, so Claude says `mixer:eq` where the gate expected `audio.mixer:eq`, and two plugins with a `mixer` would collide.

## Decision

1. **Copy, then load the copy.** For a plugin agent the SDK runner loads two copies under `<serverRoot>/data/plugin-skills/` (per server, [0099](0099-one-server-per-database.md); never in the plugin's repo): `<agent id>/skills/<skill>/` for its own skills (the folder is `audio.mixer`, so Claude says `audio.mixer:eq`, as before for core agents) and `.shared/<agent id>/shared.<plugin>/skills/<skill>/` for the `shared:<plugin>.<name>` skills it lists. The shared copy is per agent because agents of one plugin list different shared subsets and their turns run in parallel; one `shared.<plugin>` folder was rebuilt on every alternate turn. Core's `shared/` is still loaded as is, and a core agent loads its own folder as before. Only the listed skills are copied, no symlink is copied, and a copy is made again only when the files change (a stamp file holds their digest; a copy is built beside the folder and renamed in).
2. **The name Claude uses is the name everywhere.** `qualifiedSkill` maps `shared:<plugin>.<name>` to `shared.<plugin>:<name>`, and the prompt's skill list, the SDK `skills` option, a subagent's `skills` and the gate's `own_skill/2` fact use it. A plugin id has no dot and is never `shared`, an agent id has no dot, so `shared.<plugin>` and `<plugin>.<agent>` meet no other folder name: two plugins each with `eq`, and a core `eq`, are three distinct skills. The listed name in `agent.md` stays `shared:<plugin>.<name>`.
3. **Second live run** with the staged folders of an `audio` plugin (agent `audio.mixer` listing `shared:eq`, `shared:audio.eq` and its own `eq`, and a `video` plugin with the same layout), $0.0040. The runner's own `skills` option was `["shared:eq","shared.audio:eq","audio.mixer:eq"]` and Claude's init listed `audio.mixer:eq`, `shared:eq`, `shared.audio:eq`; its plugins were `audio.mixer`, `shared`, `shared.audio`, so the name asked for is the name reported.
4. **Symlinks in plugin code are a load error.** The trust hash and the snapshot copy of `agent.ts` code ([0154](0154-project-plugins.md) decision 9) are made from real paths, so an import through a linked folder named a path the copy did not hold, and failed only when loaded from the copy. `agent.ts`, or an import of it, whose path goes through a symlink is now a load error naming the file and the link, whether it points inside `.agentbus/` or leaves the repo, and `snapshotPluginCode` refuses to copy while one is in the way. Nothing is followed and nothing is resolved into the copy. An agent folder that is itself a link is not listed. Resolving links was rejected: it needs a second layout in the copy and the hash.

## Consequences

- A plugin's skill reaches Claude under one name, in the prompt, the SDK option, the gate and the init message.
- `data/plugin-skills/` is a cache like `data/plugin-code/`; it can be deleted and is rebuilt on the next turn.
- A plugin agent's own skills were not reachable before (Claude said `mixer:eq`, the gate allowed `audio.mixer:eq`); the same copy fixes them.
- A plugin that links a folder into `.agentbus/` and imports through it must copy the files in instead.
