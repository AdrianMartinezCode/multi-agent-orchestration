// What the dispatcher tests start from: an in-memory store, the deps of a
// labelling tick and the rows they seed. Call `reset` before each test.
import { resolve } from "node:path";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { SqliteUnitOfWork } from "../../../src/adapters/out/sqlite/sqlite-unit-of-work.ts";
import type { FindAgentQuery } from "../../../src/core/agent/queries/find-agent/find-agent.query.ts";
import { DomainError } from "../../../src/core/shared/domain.error.ts";
import { FindTaskChainUseCase } from "../../../src/core/task/queries/find-task-chain/find-task-chain.use-case.ts";
import { ListSubtasksUseCase } from "../../../src/core/task/queries/list-subtasks/list-subtasks.use-case.ts";
import { startLabelling } from "../../../src/features/evals/adapters/in/timer/labelling.ts";
import { FsRubricRepository } from "../../../src/features/evals/adapters/out/fs/fs-rubric.repository.ts";
import { loadRubrics } from "../../../src/features/evals/adapters/out/fs/rubrics.ts";
import { DispatchLabellingCommand } from "../../../src/features/evals/commands/dispatch-labelling/dispatch-labelling.command.ts";
import { LabelItemCommand } from "../../../src/features/evals/commands/label-item/label-item.command.ts";
import { splitOf } from "../../../src/features/evals/domain/model/judge.ts";
import { storedStatus } from "../../../src/features/evals/domain/model/judge-week.ts";
import { evalLabelsModule } from "../../../src/features/evals/eval-labels.module.ts";
import { GetEvalItemUseCase } from "../../../src/features/evals/queries/get-eval-item/get-eval-item.use-case.ts";
import { IsHeldOutUseCase } from "../../../src/features/evals/queries/is-held-out/is-held-out.use-case.ts";
import { DEFINITIONS } from "../../definitions.ts";
import { moveTask, seedTask } from "../../support/seed-task.ts";
import { taskPorts } from "../../support/tasks.ts";
import { judge } from "./label-seed.ts";

export const repo = resolve(".");
export const MISSING = "/nonexistent/project";
/** The version of the `overall` rubric as the dispatcher loads it. */
export const CURRENT = loadRubrics(DEFINITIONS).rubrics.get("overall")
  ?.sha as string;
type Deps = {
  store: SqliteDatabase;
  tasks: ReturnType<typeof taskPorts>;
  projectRoot: Parameters<typeof evalLabelsModule>[0]["projectRoot"];
  agents: { find: Parameters<typeof evalLabelsModule>[0]["findAgent"] };
  ids: Parameters<typeof evalLabelsModule>[0]["ids"];
  events: ReturnType<typeof publisher>;
  clock: Parameters<typeof startLabelling>[1];
};

/** The labelling use cases over `d`, as the server builds them. */
export function builtUseCases(d: Deps = deps()) {
  const { store } = d;
  const findTaskChain = new FindTaskChainUseCase(store.tasks);
  const getEvalItem = new GetEvalItemUseCase(
    findTaskChain,
    store.evalTasks,
    new FsRubricRepository(d.projectRoot.definitionsDir),
    d.agents.find,
  );
  // These tests read no weekly judging.
  const noJudging = {
    execute: () => storedStatus(null, "2027-01-04T00:00:00.000Z"),
  };
  return evalLabelsModule(
    {
      evalLabels: store.evalLabels,
      labelJobs: store.labelJobs,
      judgedItems: store.judgedItems,
      evalTasks: store.evalTasks,
      findAgent: d.agents.find,
      listSubtasks: new ListSubtasksUseCase(store.tasks),
      findTaskChain,
      applyTaskChanges: d.tasks.applyTaskChanges,
      announceEndedThreads: d.tasks.announceEndedThreads,
      unitOfWork: new SqliteUnitOfWork(store),
      ids: d.ids,
      clock: d.clock,
      events: d.events,
      projectRoot: d.projectRoot,
    },
    getEvalItem,
    new IsHeldOutUseCase(findTaskChain, store.evalRuns),
    noJudging,
  );
}

/** The dispatcher's round, one item labelled now and the timer. */
export const mod = async () => ({
  labellingTick: (d: Deps, now: number) =>
    builtUseCases(d).labelling.dispatchLabelling.execute(
      new DispatchLabellingCommand(now),
    ),
  labelItem: (
    d: Deps,
    ref: string,
    o: { trial?: boolean; agent?: string } = {},
  ): { taskId: string } | { error: string } => {
    try {
      return builtUseCases(d).labelling.labelItem.execute(
        new LabelItemCommand(ref, o.trial ?? false, o.agent),
      );
    } catch (e) {
      if (e instanceof DomainError) return { error: e.message };
      throw e;
    }
  },
  startLabelling: (d: Deps) =>
    startLabelling(builtUseCases(d).labelling.dispatchLabelling, d.clock),
});

export let store: SqliteDatabase;
export let specs: Record<string, object>;
export let events: { type: string }[];
export let timers: number[];
export let nextTaskId: () => string;
export const setNextTaskId = (make: () => string) => {
  nextTaskId = make;
};
let n = 0;

export function reset(): void {
  store = new SqliteDatabase(":memory:");
  events = [];
  timers = [];
  nextTaskId = () => `t_new${n++}`;
  specs = {
    "eval-labeller": {
      route: "claude-code",
      labelsEvals: true,
      maxBudgetUsd: 1,
      workspace: repo,
      workspaces: ["~", "/"],
    },
    builder: { route: "claude-code", workspace: MISSING },
  };
}

const publisher = () => ({
  publish: (e: { type: string }) => {
    events.push(e);
  },
  subscribe: () => () => {},
});

export const deps = (): Deps =>
  ({
    store,
    tasks: taskPorts(store, publisher()),
    projectRoot: { repoDir: repo, definitionsDir: DEFINITIONS },
    agents: {
      find: {
        execute: ({ id }: FindAgentQuery) => ({ id, ...specs[id] }),
      },
    },
    ids: { uuid: () => `id_${n++}`, taskId: () => nextTaskId() },
    events: publisher(),
    clock: {
      now: () => Date.now(),
      every: (ms: number) => {
        timers.push(ms);
        return () => {};
      },
    },
  }) as unknown as Deps;

export function seed(
  id: string,
  o: {
    agent?: string;
    by?: "human" | "evals:e_h";
    parent?: string;
    workspace?: string;
    input?: string;
  } = {},
) {
  seedTask(store.tasks, {
    id,
    agent: o.agent ?? "builder",
    requestedBy: o.by ?? "human",
    input: o.input ?? "do it",
    ...(o.parent && { parentTaskId: o.parent }),
    ...(o.workspace && { workspace: o.workspace }),
  });
}
/** A judged task for each id, judged one hour apart in the order given. */
export function queue(...ids: string[]) {
  ids.forEach((id, i) => {
    seed(id);
    judge(store, id, "fail", { at: `2026-12-19T1${i}:00:00.000Z` });
  });
}
export const settings = (patch: object = {}) =>
  store.labelJobs.setSettings({ enabled: true, ...patch });
export const tick = async () => (await mod()).labellingTick(deps(), Date.now());
export const made = (by: "evals:label" | "evals:label-trial" = "evals:label") =>
  store.tasks.list({ requestedBy: by });
export const jobs = () => store.labelJobs.list();
export function end(
  id: string,
  state: "completed" | "failed" | "canceled",
  error?: string,
) {
  moveTask(store.tasks, id, "working");
  moveTask(store.tasks, id, state, { ...(error && { error }) });
}
export function human(taskId: string) {
  store.evalLabels.add({
    id: `l_${n++}`,
    taskId,
    rubric: "overall",
    verdict: "pass",
    by: "human",
    split: splitOf(taskId),
    at: new Date().toISOString(),
  });
}
export function holdOut(taskId: string) {
  store.evalRuns.create({
    id: "e_h",
    target: "builder",
    suite: "holdout",
    kind: "regression",
    gitSha: null,
    dirty: false,
    trials: 1,
    status: "completed",
    costUsd: 0,
    createdBy: "human",
    startedAt: "2026-12-19T08:00:00.000Z",
    endedAt: null,
    pid: null,
    host: null,
  });
  seed(taskId, { by: "evals:e_h" });
  judge(store, taskId, "fail");
}
