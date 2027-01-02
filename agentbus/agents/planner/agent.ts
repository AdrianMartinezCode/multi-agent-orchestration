// A repo outline and its commands, to size a task (ADR 0086, 0120).
import { repoCommandsTool, repoOutlineTool } from "../../shared/repo-tools.ts";
import { defineAgent } from "../../../src/sdk/agent.ts";

export default defineAgent({ tools: [repoOutlineTool, repoCommandsTool] });
