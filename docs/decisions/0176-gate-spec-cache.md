# 0176. The gate reuses agent specs until a file they come from changes

Date: 2026-12-24. Status: accepted.

## Context

The gate asked `loadAllSpecs` for every agent on each decision. In a warm
`researcher` golden case that was 42 of 51 s of CPU (82%): reading and parsing
every `agent.md`, team, workflow, skill and subagent file again.

## Decision

`specLoader` (`src/adapters/definitions/spec-cache.ts`) keeps the last specs
with a signature of their inputs and reads again only when the signature
changes. The signature is taken before each read and holds inode, size, mtime
and ctime of every file and folder below: the agents folder, core's `agents/`,
`teams/`, `workflows/`, `shared/` and `user/`, the memory folder (role notes in
the feature context), each plugin's whole definitions folder and `user/`, plus
the plugin roots themselves (paths and trusted hash) as `PluginRoots` gives them
now. A missing folder signs as `-`, so a file created later changes it. If the
signature cannot be taken (unreadable folder, more than 32 levels deep), the
specs are read in full and nothing is kept. Each call gets a `structuredClone`,
so a caller that changes a spec cannot change the next one's. `prologDeps`
uses it; the gate tests' `tracedGate` too.

## Consequences

- An edit applies on the next decision, with no timer. A same-size edit within
  one filesystem timestamp tick (ns on ext4, 1 to 2 s on some network or FAT
  filesystems) whose inode and ctime also stay equal is not seen until the next
  change; accepted.
- A workspace path reached through a symlink that is retargeted is not signed;
  the specs keep the old real path until another input changes.
- The rules reload check (`assigned()` in `PrologRules`) still reads each
  agent's and team's `rules:` on every decision; left for a follow-up.
