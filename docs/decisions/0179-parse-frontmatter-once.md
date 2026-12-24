# 0179. Frontmatter is parsed once per text

Date: 2026-12-24. Status: accepted.

## Context

The spec cache of [ADR 0176](0176-gate-spec-cache.md) serves the gate only. The
page's routes and the dispatcher's idle poll still load every agent, and each
load reads its team and every workflow file again, so one `GET /api/agents`
parsed the same YAML many times over. That took 160 to 720 ms of the server's
one thread. Every other request of a page load waited behind it (`/api/plugins`
needs 12 ms and answered after 330 to 660 ms), and on a busy machine the page
showed "Loading plugins…" for over a second.

## Decision

`splitFrontmatter` keeps the parsed YAML in a map keyed by the YAML text. Files
are still read on every call, so an edit is a new key and applies at once: no
signature, no margin for same-tick writes. Each caller gets a
`structuredClone`. A text that does not parse is not kept, so its error names
the file that was asked for. The map holds 2000 texts; the oldest go first.

Not chosen: `specLoader` for the routes. They need the agents that fail to load,
with their error, which the spec cache leaves out, and it would not help the
team and workflow listings.

## Consequences

- `GET /api/agents` alone went from 160 to 720 ms to about 65 ms on the demo
  database, and the idle poll costs about a third of the CPU it did.
- The routes and the poll still read every file each time. If that shows up,
  the poll (`instantiatedAgents` and `taskLimits` in `src/main/stack.ts`) is the
  next place to look.
