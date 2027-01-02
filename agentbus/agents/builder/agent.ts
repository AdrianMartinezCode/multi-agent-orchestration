// The repo's own commands as a tool, shared with the other agents that run
// checks (ADR 0086).
import { repoCommandsTool } from "../../shared/repo-tools.ts";
import { defineAgent } from "../../../src/sdk/agent.ts";

export default defineAgent({ tools: [repoCommandsTool] });
