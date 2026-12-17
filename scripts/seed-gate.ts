// Gate decisions for the demo, decided by the real rules (ADR 0153): the Gate
// page shows their proof trees. Two are recorded as the default mode would
// record them (an ask and a denial), one allow is recorded too so the Allows
// filter has a tree, and one ask ran with recording off, so the page shows
// "Trace not recorded" and Re-evaluate.
import { join } from "node:path";
import { loadSpecs } from "../src/adapters/definitions/agents.ts";
import { PrologEngine } from "../src/adapters/swipl/engine.ts";
import { createPrologGate } from "../src/adapters/swipl/gate.ts";
import { PrologRules } from "../src/adapters/swipl/rules.ts";
import type { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { auditDetail } from "../src/core/domain/gate.ts";
import { teamsDirFor } from "../src/core/domain/team.ts";

const ROOT = join(import.meta.dirname, "..");

export async function seedGate(store: SqliteStore): Promise<void> {
  const agentsDir = join(ROOT, "agents");
  const engine = await PrologEngine.start();
  const rules = new PrologRules(
    engine,
    join(ROOT, "rules"),
    agentsDir,
    teamsDirFor(agentsDir),
  );
  const specs = loadSpecs(agentsDir);
  const traced = createPrologGate({
    rules,
    agents: () => specs,
    traceMode: () => "all",
  });
  const untraced = createPrologGate({
    rules,
    agents: () => specs,
    traceMode: () => "off",
  });
  const builder = specs.find((s) => s.id === "builder");
  if (!builder) throw new Error("seed-gate: no builder agent");

  const decide = async (
    gate: typeof traced,
    command: string,
    tainted: boolean,
  ) => {
    const result = await gate({
      agent: "builder",
      spec: builder,
      action: { kind: "tool", tool: "Bash", input: { command } },
      workdir: "/home/demo/repo",
      thread: {
        id: "t-demo-fix",
        hops: 0,
        turns: 0,
        ...(tainted && { tainted }),
      },
    });
    store.audit({
      agent: "builder",
      action: "tool:Bash",
      args: { command },
      decision: result.decision,
      rule: result.rule,
      ...auditDetail(result),
    });
  };

  // An allow; the same command in a tainted thread, which asks (taint step);
  // the agent's own rule denying a push; a compound command denied by the
  // core rule; and a tainted ask recorded with recording off.
  await decide(traced, "git status", false);
  await decide(traced, "git status", true);
  await decide(traced, "git push -u origin fix/greet-typo", false);
  await decide(traced, "pnpm test && rm -rf build", false);
  await decide(untraced, "git diff", true);
}
