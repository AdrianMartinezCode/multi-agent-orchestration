// One Prolog engine per test file (ADR 0031) and the gate over the
// project's rules/ folder, or a copy of it with an extra clause.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrologEngine } from "../src/adapters/out/swipl/engine.ts";
import type { Granted } from "../src/adapters/out/swipl/prolog-action.policy.ts";
import type { PluginRoot } from "../src/core/plugin/domain/model/plugin-root.ts";
import { prologDeps } from "../src/main/deps.ts";
import { RULES } from "./definitions.ts";

export const RULES_DIR = RULES;

export const engine = await PrologEngine.start();

/**
 * Gate and reachability over the given agents folder. One rules folder per
 * test file: two folders on one engine replace each other's clauses. Team
 * rules are read from `teams/` next to `agentsDir`, or `opts.teamsDir`.
 */
export const prolog = (
  agentsDir: string,
  opts: {
    rulesDir?: string;
    teamsDir?: string;
    granted?: Granted;
    plugins?: PluginRoot[];
  } = {},
) =>
  prologDeps({
    engine,
    rulesDir: opts.rulesDir ?? RULES_DIR,
    agentsDir,
    ...(opts.teamsDir && { teamsDir: opts.teamsDir }),
    ...(opts.granted && { granted: opts.granted }),
    ...(opts.plugins && { plugins: opts.plugins }),
  });

/** A temp copy of rules/ with `clause` as the first decide_rule/4 clause. */
export function rulesWithFirst(clause: string): string {
  const dir = mkdtempSync(join(tmpdir(), "rules-"));
  cpSync(RULES_DIR, dir, { recursive: true });
  const file = join(dir, "core", "gate.pl");
  const text = readFileSync(file, "utf8");
  const first = "decide_rule(human, _, allow, 'human_any/0') :- !.\n";
  if (!text.includes(first)) throw new Error("gate.pl changed: update helper");
  writeFileSync(file, text.replace(first, `${first}${clause}\n`));
  return dir;
}
