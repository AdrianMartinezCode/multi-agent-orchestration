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

**Racily clean files.** File timestamps move by a kernel tick, not by a
nanosecond: in 2000 pairs of back-to-back same-size in-place writes on the
development machine (WSL2, ext4), 1501 pairs had identical inode, size, mtime
and ctime. Without more, a file edited, signed and read, then edited again in
the same tick, would keep the old permission until some other input changed
(git calls this "racily clean"). So the signature carries the newest mtime or
ctime it signed, and the time before the walk is taken first. When that stamp
is within `RACY_MARGIN_MS` (2 s, which also covers filesystems with 1 to 2 s
timestamps) of that time, or after it, the specs are read and returned but not
kept; the next call reads again. Once every file is older than the margin a
read is kept as before. The clock is a parameter (`Date.now` by default), so
tests need no sleep.

## Consequences

- An edit applies on the next decision, with no timer, including a same-size
  edit in the same tick as the previous write: such a file is too new to be
  kept.
- The signed trees include the memory folder, which agents write to. For 2 s
  after a note is saved every decision reads the specs in full. Accepted: it is
  the cost the cache had before, for a short window.
- A workspace path reached through a symlink needs no signature: specs hold the
  path `projectPath` gives (it does not follow symlinks), and `realPath` runs at
  decision time (`workspaceRoots` in `src/adapters/swipl/facts.ts`, `specsAt`).
  A retargeted link applies on the next decision.
- Measured over the real agents folder (about 25 agents loaded): CPU per
  decision from about 91 ms to about 23 ms.
- The rules reload check (`assigned()` in `PrologRules`) still reads each
  agent's and team's `rules:` on every decision; left for a follow-up.
