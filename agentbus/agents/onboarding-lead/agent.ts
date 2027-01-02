// A repo outline and its commands, to profile a target repo (ADR 0086, 0120, 0160).

import { defineAgent } from "../../../src/sdk/agent.ts";
import { repoCommandsTool, repoOutlineTool } from "../../shared/repo-tools.ts";

export default defineAgent({ tools: [repoOutlineTool, repoCommandsTool] });
