// A repo outline and its commands, to profile a target repo (ADR 0086, 0120, 0160).
import { repoCommandsTool, repoOutlineTool } from "../../shared/repo-tools.ts";
import { defineAgent } from "../../../src/sdk/agent.ts";

export default defineAgent({ tools: [repoOutlineTool, repoCommandsTool] });
