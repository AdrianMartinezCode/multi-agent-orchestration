// Scoped agent memory (ADR 0125) as a feature module (ADR 0128, 0132).
import { defineFeature } from "../types.ts";
import { MEMORY_CLI } from "./cli.ts";
import { memoryContext } from "./context.ts";
import { MEMORY_TOOLS } from "./tools.ts";

export const memory = defineFeature({
  id: "memory",
  context: memoryContext,
  tools: MEMORY_TOOLS,
  cli: [MEMORY_CLI],
});
