// Where this repo's own definition folders are, for the tests that read them.
// A temporary project of a test keeps its own layout and does not use these.
import { join } from "node:path";

/** Holds agents, teams, shared, rules, config, templates, evals and user. */
export const DEFINITIONS = join(import.meta.dirname, "..", "agentbus");
export const AGENTS = join(DEFINITIONS, "agents");
export const RULES = join(DEFINITIONS, "rules");
