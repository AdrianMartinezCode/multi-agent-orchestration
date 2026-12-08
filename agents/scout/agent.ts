// A repo outline to start a map from (ADR 0086).
import { repoOutlineTool } from "../../shared/repo-tools.ts";
import { defineAgent } from "../../src/agent-code.ts";

export default defineAgent({ tools: [repoOutlineTool] });
