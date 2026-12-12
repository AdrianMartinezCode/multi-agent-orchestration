import type { AgentId } from "./types.ts";

/** Who asked: an agent, the human, or an outside session `external:<name>`. */
export type Caller = AgentId | "human" | `external:${string}`;
