// Scoped agent memory (ADR 0125) as a feature module (ADR 0128, 0132).
import { defineFeature } from "../adapter-types.ts";
import { MEMORY_CLI } from "./adapters/cli.ts";
import { memoryRoutes } from "./adapters/route.ts";
import { CLAUDE_MEMORY, claudeMemoryFacts } from "./app/claude-field.ts";
import { memoryContext } from "./app/context.ts";
import { memoryDir } from "./app/names.ts";
import { MEMORY_TOOLS } from "./app/tools.ts";
import { memoryView } from "./app/view.ts";

export const memory = defineFeature({
  id: "memory",
  context: memoryContext,
  tools: MEMORY_TOOLS,
  frontmatter: [CLAUDE_MEMORY],
  facts: claudeMemoryFacts,
  factNames: ["claude_memory"],
  routes: memoryRoutes,
  cli: [MEMORY_CLI],
  // Role and every project's topics (ADR 0125).
  agentView: (agent) => ({
    memory: memoryView(memoryDir(agent.memoryRoot, agent.id), agent.dir),
  }),
});
