// Scoped agent memory (ADR 0125) as a feature module (ADR 0128, 0132).
import { defineFeature } from "../types.ts";
import { memoryContext } from "./context.ts";

export const memory = defineFeature({
  id: "memory",
  context: memoryContext,
});
