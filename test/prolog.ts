// One Prolog engine per test file (ADR 0031) and the gate over the
// project's rules/ folder.
import { join } from "node:path";
import { prologDeps } from "../src/prolog/deps.ts";
import { PrologEngine } from "../src/prolog/engine.ts";

export const RULES_DIR = join(import.meta.dirname, "..", "rules");

export const engine = await PrologEngine.start();

/** Gate and reachability over `rules/` and the given agents folder. */
export const prolog = (agentsDir: string) =>
  prologDeps({ engine, rulesDir: RULES_DIR, agentsDir });
