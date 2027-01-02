// The repo's build and dev commands, to start its page (ADR 0086, 0101).

import { defineAgent } from "../../../src/sdk/agent.ts";
import { repoCommandsTool } from "../../shared/repo-tools.ts";

export default defineAgent({ tools: [repoCommandsTool] });
