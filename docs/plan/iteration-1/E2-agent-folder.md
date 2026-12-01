# E2. Agent folder

Status: not started
Depends on: E0
Read first: [architecture.md § Agent definition](../../architecture.md#agent-definition), ADR [0004](../../decisions/0004-one-agent-contract.md)

## Goal

`new Agent({ dir })` turns a folder into an `AgentSpec`, re-read from disk on every turn so edits apply on the next turn with no watcher and no restart.

## Scope

- `src/agent.ts`:

```ts
class Agent {
  constructor(opts: { dir: string; model?: string });  // opts override frontmatter
  readonly id: AgentId;                                 // folder basename
  load(): AgentSpec;                                    // reads agent.md + memory/MEMORY.md now
  appendMemory(note: string, tag?: string): void;       // used by the remember tool
}
function loadAgents(root: string): Agent[];             // every subfolder of agents/ with an agent.md
```

- Frontmatter keys used in iteration 1: `name`, `model`, `can_message`. Others (`route`, `tools`, `subscribes`, `id`) are accepted and ignored, so later folders don't break.
- Validation with clear errors (missing `agent.md`, missing `model`, `can_message` not a list). A bad file fails that agent's turn, not the whole process.
- `memory/MEMORY.md` missing → empty string. `appendMemory` creates it if needed.
- `appendMemory(note, tag)` writes `- <note> <!-- msg:<tag> -->` and skips the write if a line with that tag already exists (idempotent replay, see README decision 3).

## Acceptance (`test/agent.test.ts`)

- [ ] Loads a fixture folder into the expected `AgentSpec`.
- [ ] Edit `agent.md` on disk between two `load()` calls → second call sees the new prompt and `can_message` (checklist item 5).
- [ ] Constructor `model` override wins over frontmatter.
- [ ] Missing `MEMORY.md` → `memory: ""`; `appendMemory` creates it.
- [ ] `appendMemory` with the same tag twice writes one line.
- [ ] Invalid frontmatter throws an error naming the file and field.

## ADRs to write

- Frontmatter parser choice (e.g. `gray-matter` vs `yaml` + split) and the validation approach.

## Out of scope

`rules/`, `knowledge/`, `skills/`, `events.yaml`, `tools.ts`, `shared/` overrides, file watching.
