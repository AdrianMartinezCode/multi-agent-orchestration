// Demo runs of the adaptive-change workflow (ADR 0120): a trivial fix done in
// one step, a medium change mid-run on its second plan version, and a large
// change waiting for approval. Tasks and plans only; nothing runs.
import type { PlanStep } from "../src/features/plans/ports/store.ts";
import type { Store } from "../src/ports/store/store.ts";

const WF = "adaptive-change";

const step = (
  id: string,
  template: string,
  title: string,
  dependsOn: string[] = [],
  extra: Partial<PlanStep> = {},
): PlanStep => ({ id, template, title, dependsOn, acceptance: [], ...extra });

function run(store: Store, request: string) {
  const task = store.tasks.create({
    agent: "lead",
    requestedBy: "human",
    input: `Workflow: ${WF}\nWorkspace: ~/multi-agent-orquestration\n\n${request}`,
    budgetUsd: 14,
  });
  store.tasks.setState(task.id, "working");
  return task;
}

/** A subtask for `step` of the run, left in `state`. */
function sub(
  store: Store,
  parent: string,
  agent: string,
  stepId: string,
  state: "working" | "completed",
) {
  const t = store.tasks.create({
    agent,
    requestedBy: "lead",
    parentTaskId: parent,
    input: `Workflow: ${WF}, step: ${stepId}\n\nDo ${stepId}.`,
  });
  store.tasks.setState(t.id, "working");
  if (state === "completed") {
    store.tasks.setState(t.id, "completed", { result: "Done." });
  }
  store.tasks.addCost(t.id, 0.4);
  return t;
}

export function seedPlans(store: Store): void {
  // 1. Large, waiting for approval: the oldest of the three.
  const large = run(
    store,
    "Let a team carry its own budget: team.md gets max_budget_usd and every task to the team draws from it.",
  );
  store.plans.revise(
    large.id,
    WF,
    {
      size: "large",
      rationale:
        "Touches team loading, the task store (a new column), the delegation guards in Prolog and the Teams view. Two outside questions: how other orchestrators split budgets.",
      risks: ["schema change on tasks", "changes the delegation guards"],
      steps: [
        step("scout", "scout", "Map where budgets are read and split"),
        step(
          "research",
          "research",
          "How do other orchestrators share budgets?",
        ),
        step("spec", "spec", "Spec the team budget", ["scout", "research"], {
          gate: "human",
        }),
        step("build", "build", "Build it, tests first", ["spec"], {
          acceptance: ["pnpm check passes", "budget split covered by tests"],
        }),
        step("review", "review", "Review the branch", ["build"]),
        step("ui-check", "ui-check", "Check the Teams view shows the budget", [
          "build",
        ]),
      ],
      by: "planner",
    },
    { approval: "pending" },
  );
  store.tasks.append(large.id, "plan.updated", { version: 1, by: "planner" });

  // 2. Trivial, done in one step without approval.
  const trivial = run(store, "Fix the typo 'recieve' in the tasks guide.");
  store.plans.revise(
    trivial.id,
    WF,
    {
      size: "trivial",
      rationale:
        "One word in one markdown file; nothing to check beyond the diff.",
      risks: [],
      steps: [
        step("build", "build", "Fix the typo", [], {
          acceptance: ["the word is spelled right"],
        }),
      ],
      by: "planner",
    },
    { approval: "not-required" },
  );
  sub(store, trivial.id, "builder", "build", "completed");
  store.tasks.setState(trivial.id, "completed", {
    result: "Branch claude/fix-typo.",
  });

  // 3. Medium, mid-run on v2: the scout found a page change, so a UI check was added.
  const medium = run(
    store,
    "Add GET /api/health with uptime and queue depth, and show it in the page header.",
  );
  const v1 = [
    step("scout", "scout", "Find where the server routes and the header live"),
    step("spec", "spec", "Spec the endpoint and the header badge", ["scout"], {
      gate: "human",
    }),
    step("build", "build", "Build the endpoint and badge", ["spec"], {
      acceptance: [
        "pnpm check passes",
        "GET /api/health answers 200 with uptime",
      ],
    }),
    step("review", "review", "Review the branch", ["build"], {
      acceptance: ["no findings left"],
    }),
  ];
  store.plans.revise(
    medium.id,
    WF,
    {
      size: "medium",
      rationale:
        "A new route plus a header change: two areas and a design choice (what counts as healthy), so a spec with your approval.",
      risks: ["the header layout at phone width"],
      steps: v1,
      by: "planner",
    },
    { approval: "pending" },
  );
  store.plans.setApproval(medium.id, {
    approval: "approved",
    by: "lead",
    note: "human approved",
  });
  sub(store, medium.id, "scout", "scout", "completed");
  sub(store, medium.id, "architect", "spec", "completed");
  store.plans.revise(
    medium.id,
    WF,
    {
      size: "medium",
      rationale:
        "A new route plus a header change: two areas and a design choice (what counts as healthy), so a spec with your approval. The header badge needs a look in a browser.",
      risks: ["the header layout at phone width"],
      steps: [
        ...v1,
        step(
          "ui-check",
          "ui-check",
          "Check the header badge at desktop and phone width",
          ["build"],
          {
            acceptance: ["badge readable at 375 px"],
          },
        ),
      ],
      reason:
        "The scout found the header is shared by every view: add a UI check beside the review.",
      by: "lead",
    },
    { approval: "pending" },
  );
  store.plans.setApproval(medium.id, {
    approval: "approved",
    by: "lead",
    note: "human approved v2",
  });
  sub(store, medium.id, "builder", "build", "working");
  store.tasks.addCost(medium.id, 2.1);
  store.tasks.append(medium.id, "plan.updated", { version: 2, by: "lead" });
}
