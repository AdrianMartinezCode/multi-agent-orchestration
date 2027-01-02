// Gate decisions for the demo, decided by the real rules (ADR 0153): the Gate
// page shows their proof trees. Two are recorded as the default mode would
// record them (an ask and a denial), one allow is recorded too so the Allows
// filter has a tree, and one ask ran with recording off, so the page shows
// "Trace not recorded" and Re-evaluate.
import { join } from "node:path";
import {
  loadAgents,
  loadable,
} from "../src/adapters/out/definitions/agents.ts";
import type { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import { PrologEngine } from "../src/adapters/out/swipl/engine.ts";
import { PrologActionPolicy } from "../src/adapters/out/swipl/prolog-action.policy.ts";
import { PrologRules } from "../src/adapters/out/swipl/rules.ts";
import { teamsDirFor } from "../src/core/agent/domain/model/team.ts";
import { auditDetail } from "../src/core/gate/domain/model/gate-result.ts";

const ROOT = join(import.meta.dirname, "..");

export async function seedGate(store: SqliteDatabase): Promise<void> {
  const agentsDir = join(ROOT, "agentbus", "agents");
  const engine = await PrologEngine.start();
  const rules = new PrologRules(
    engine,
    join(ROOT, "agentbus", "rules"),
    agentsDir,
    teamsDirFor(agentsDir),
  );
  const specs = loadable(loadAgents(agentsDir));
  const traced = new PrologActionPolicy({
    rules,
    agents: () => specs,
    traceMode: () => "all",
  });
  const untraced = new PrologActionPolicy({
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
    const result = await gate.decide({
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
