// A repo outline and its commands, for the spec's Changes and Done when (ADR 0086).

import { defineAgent } from "../../../src/sdk/agent.ts";
import { repoCommandsTool, repoOutlineTool } from "../../shared/repo-tools.ts";

export default defineAgent({ tools: [repoOutlineTool, repoCommandsTool] });
