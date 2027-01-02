// A repo outline to start a map from (ADR 0086).
import { repoOutlineTool } from "../../shared/repo-tools.ts";
import { defineAgent } from "../../../src/sdk/agent.ts";

export default defineAgent({ tools: [repoOutlineTool] });
