// The repo's build and dev commands, to start its page (ADR 0086, 0101).
import { repoCommandsTool } from "../../shared/repo-tools.ts";
import { defineAgent } from "../../src/agent-code.ts";

export default defineAgent({ tools: [repoCommandsTool] });
