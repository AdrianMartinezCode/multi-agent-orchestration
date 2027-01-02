// A repo outline and its commands, to profile a target repo (ADR 0086, 0165).
import { repoCommandsTool, repoOutlineTool } from "../../shared/repo-tools.ts";
import { defineAgent } from "../../../src/sdk/agent.ts";

export default defineAgent({ tools: [repoOutlineTool, repoCommandsTool] });
