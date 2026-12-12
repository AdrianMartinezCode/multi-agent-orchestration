// The shared types, split by aggregate. This barrel keeps the ~170 importers
// working; they move to the aggregate files one at a time (hexagonal plan, phase 1).
export type * from "./action.ts";
export type * from "./agent-spec.ts";
export type * from "./gate.ts";
export type * from "./message.ts";
export type * from "./tool.ts";
export type * from "./turn.ts";
