# E0. Scaffold and shared types

Status: done
Read first: [architecture.md](../../architecture.md) (Messaging, Agent contract, Model routing), ADR [0003](../../decisions/0003-a2a-messages-mcp-tools.md), [0004](../../decisions/0004-one-agent-contract.md), [0007](../../decisions/0007-iterative-delivery.md)

## Goal

An empty but working TypeScript project where `pnpm check` runs, plus the shared types every other epic codes against. After this epic, E1–E4 can start in parallel.

## Scope

- `package.json` (pnpm, `"type": "module"`, Node LTS in `engines`), `tsconfig.json` (strict), Vitest, a linter (ESLint flat config or Biome; pick one and record it).
- Scripts: `typecheck`, `lint`, `test`, `check` (all three), `cli` (runs `src/cli.ts` via `tsx`).
- `.gitignore` (`node_modules`, `data/`, `*.db`, `.env`).
- `.env.example` with `OPENROUTER_API_KEY=` and `OLLAMA_BASE_URL=`.
- `src/types.ts` with the shapes below. Types only, no logic.
- One trivial test so `pnpm test` runs.
- Update CLAUDE.md "Status" and "Planned commands" once `pnpm check` exists.

## Shared types (`src/types.ts`)

Keep these close to the architecture; later iterations extend them, they should not need renaming.

```ts
export type AgentId = string;

// Envelope: same fields as architecture.md. Only "tell" is used in iteration 1,
// but the full union is kept so the shape matches A2A-style kinds.
export type Envelope = {
  id: string;
  thread: string;
  from: AgentId | "human";
  to: AgentId;                 // topics deferred
  kind: "tell" | "ask" | "reply" | "event" | "task";
  replyTo?: string;
  body: string;
  hops: number;
  createdAt: string;           // ISO 8601
};

export type MessageStatus = "queued" | "claimed" | "done" | "failed";

export type AgentSpec = {
  id: AgentId;                 // folder name
  name: string;
  model: string;               // alias from config/models.json
  canMessage: AgentId[];
  systemPrompt: string;        // body of agent.md
  memory: string;              // contents of memory/MEMORY.md ("" if missing)
  dir: string;
};

export type Action =
  | { kind: "send_message"; to: AgentId; body: string }
  | { kind: "remember"; note: string };

export type GateDecision = "allow" | "deny" | "ask";
export type GateResult = { decision: GateDecision; rule: string };

export type ToolCall = { id: string; name: string; args: Record<string, unknown> };

export type ChatMessage =
  | { role: "system" | "user" | "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export type ToolSpec = { name: string; description: string; parameters: object }; // JSON Schema

export type TurnRequest = { model: string; messages: ChatMessage[]; tools: ToolSpec[] };

export type TurnEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; call: ToolCall }
  | { type: "done"; usage?: { inputTokens: number; outputTokens: number } };
```

## Acceptance

- [x] `pnpm install && pnpm check` passes on a clean clone.
- [x] `src/types.ts` compiles and exports the types above.
- [x] `pnpm cli` runs (may just print usage).
- [x] CLAUDE.md status and commands updated.

## ADRs to write

- Linter choice (ESLint vs Biome) and TS runner (`tsx`). → [ADR 0009](../../decisions/0009-tooling-biome-tsx.md)

## Out of scope

Any logic, any dependency not needed for tooling (`better-sqlite3`, `openai`, etc. arrive with their epics).
