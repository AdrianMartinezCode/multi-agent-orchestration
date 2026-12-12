// Demo runs of the verify-change verification loop (ADR 0119): one passed in
// two iterations, one verifying its second iteration, one that ran out and
// asks the human. Tasks and results only; their threads hold no messages, so
// nothing runs.

import type { Store } from "../src/ports/store/store.ts";
import type { Task } from "../src/ports/store/task.ts";

const W = "verify-change";

export function seedVerificationLoop(store: Store): void {
  const t = store.tasks;
  const run = (request: string, cost: number): Task => {
    const task = t.create({
      agent: "lead",
      team: "dev",
      requestedBy: "external:term",
      input: `Workflow: ${W}\nWorkspace: /home/demo/app\n\n${request}`,
      budgetUsd: 8,
    });
    t.setState(task.id, "working");
    t.addCost(task.id, cost);
    return task;
  };
  const step = (
    parent: Task,
    agent: string,
    file: string,
    n: number,
    result?: string,
    cost = 0.3,
  ) => {
    const c = t.create({
      agent,
      requestedBy: "lead",
      parentTaskId: parent.id,
      input: `Workflow: ${W}, file: ${file}, iteration: ${n}/3\nWorkspace: /home/demo/app\n\nCheck branch claude/demo against the criteria.`,
      budgetUsd: 1,
    });
    t.setState(c.id, "working");
    t.addCost(c.id, cost);
    if (result !== undefined) t.setState(c.id, "completed", { result });
  };

  const passed = run("Add a --json flag to `pnpm cli teams`.", 0.4);
  step(
    passed,
    "builder",
    "make.md",
    1,
    "Branch `claude/teams-json`, pnpm check passes.",
    0.9,
  );
  step(
    passed,
    "verifier",
    "run-checks.md",
    1,
    "Verdict: fail\n- [blocking] test/teams.test.ts — the --json case is skipped with it.skip (criterion 4)\nChecked: pnpm check exit 0",
  );
  step(
    passed,
    "reviewer",
    "review.md",
    1,
    "Verdict: fail\n- [blocking] src/cli/teams.ts:41 — broken team files are left out of the JSON (criterion 2)\n- [minor] the help text does not name --json",
    0.6,
  );
  step(
    passed,
    "builder",
    "make.md",
    2,
    "Fixed both on `claude/teams-json`.",
    0.5,
  );
  step(
    passed,
    "verifier",
    "run-checks.md",
    2,
    "Verdict: pass\nChecked: pnpm check exit 0",
  );
  step(
    passed,
    "reviewer",
    "review.md",
    2,
    "Verdict: pass\n- [minor] the help text does not name --json",
    0.5,
  );
  t.setState(passed.id, "completed", {
    result:
      "Passed in 2 iterations on `claude/teams-json`; one minor finding left.",
  });

  const verifying = run("Show the cost of each subtask in the task tree.", 0.3);
  step(
    verifying,
    "builder",
    "make.md",
    1,
    "Branch `claude/subtask-cost`.",
    1.1,
  );
  step(
    verifying,
    "verifier",
    "run-checks.md",
    1,
    "Verdict: fail\n- [blocking] pnpm test — web/test/task-tree.test.tsx fails: cost shows $NaN for a task with no runs (criterion 3)\nChecked: pnpm check exit 1",
  );
  step(verifying, "reviewer", "review.md", 1, "Verdict: pass", 0.5);
  step(
    verifying,
    "builder",
    "make.md",
    2,
    "Fixed the NaN on `claude/subtask-cost`.",
    0.4,
  );
  step(
    verifying,
    "verifier",
    "run-checks.md",
    2,
    "Verdict: pass\nChecked: pnpm check exit 0",
  );
  step(verifying, "reviewer", "review.md", 2);

  const asking = run("Retry a failed webhook delivery with backoff.", 0.6);
  const same =
    "- [blocking] src/webhooks.ts:88 — a retry after a restart starts the backoff from zero (criterion 2)";
  step(asking, "builder", "make.md", 1, "Branch `claude/webhook-retry`.", 1.2);
  step(
    asking,
    "verifier",
    "run-checks.md",
    1,
    "Verdict: pass\nChecked: pnpm check exit 0",
  );
  step(
    asking,
    "reviewer",
    "review.md",
    1,
    `Verdict: fail\n${same}\n- [blocking] src/webhooks.ts:102 — no upper bound on the delay (criterion 3)`,
    0.6,
  );
  step(asking, "builder", "make.md", 2, "Capped the delay.", 0.5);
  step(
    asking,
    "verifier",
    "run-checks.md",
    2,
    "Verdict: pass\nChecked: pnpm check exit 0",
  );
  step(asking, "reviewer", "review.md", 2, `Verdict: fail\n${same}`, 0.5);
  step(asking, "builder", "make.md", 3, "Stored the attempt count.", 0.6);
  step(
    asking,
    "verifier",
    "run-checks.md",
    3,
    "Verdict: pass\nChecked: pnpm check exit 0",
  );
  step(
    asking,
    "reviewer",
    "review.md",
    3,
    "Verdict: fail\n- [blocking] src/webhooks.ts:91 — the stored attempt count is never reset after a success (criterion 2)",
    0.5,
  );
  t.setState(asking.id, "input-required", {
    question:
      "verify-change ran out of iterations (3/3): one blocking finding is open (src/webhooks.ts:91, attempt count never reset). Accept, one more iteration, or stop?",
  });
}
