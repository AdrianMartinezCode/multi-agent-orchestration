// A repo outline to start a map from (ADR 0086).

import { defineAgent } from "../../../src/sdk/agent.ts";
import { repoOutlineTool } from "../../shared/repo-tools.ts";

export default defineAgent({ tools: [repoOutlineTool] });
