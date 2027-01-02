// Runs over the real stack (ADR 0162 §6, §9): case files of core and of each
// plugin, with the plugin's id on its agents, and the use cases the evals module
// builds from a server's ports.

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { SqliteUnitOfWork } from "../../../src/adapters/out/sqlite/sqlite-unit-of-work.ts";
import {
  corePluginRoot,
  type PluginRoot,
} from "../../../src/core/plugin/domain/model/plugin-root.ts";
import { FindTaskChainUseCase } from "../../../src/core/task/queries/find-task-chain/find-task-chain.use-case.ts";
import {
  caseSources,
  loadAllCases,
} from "../../../src/features/evals/adapters/out/fs/all-cases.ts";
import { loadCases } from "../../../src/features/evals/adapters/out/fs/cases.ts";
import { JudgeSampleCommand } from "../../../src/features/evals/commands/judge-sample/judge-sample.command.ts";
import { JudgeWeekCommand } from "../../../src/features/evals/commands/judge-week/judge-week.command.ts";
import { StartEvalRunCommand } from "../../../src/features/evals/commands/start-eval-run/start-eval-run.command.ts";
import { judgeParallel } from "../../../src/features/evals/domain/model/judge-sample.ts";
import {
  lastFullWeek,
  WEEKLY_REQUESTER,
} from "../../../src/features/evals/domain/model/judge-week.ts";
import { evalRunsModule } from "../../../src/features/evals/eval-runs.module.ts";
import type { JudgedItemReader } from "../../../src/features/evals/ports/out/judged-item.reader.ts";
import { GetEvalRunQuery } from "../../../src/features/evals/queries/get-eval-run/get-eval-run.query.ts";
import { GetJudgingStatusQuery } from "../../../src/features/evals/queries/get-judging-status/get-judging-status.query.ts";
import { ListEvalRunsQuery } from "../../../src/features/evals/queries/list-eval-runs/list-eval-runs.query.ts";
import { systemClock } from "../../clock.ts";
import { aTask } from "../../core/fakes/a-task.ts";
import { AGENTS, DEFINITIONS } from "../../definitions.ts";
import { hostPorts } from "../../ports.ts";
import { prolog } from "../../prolog.ts";
import { fsProject, projectDeps } from "../../support/agents.ts";
import { moveTask, seedTask } from "../../support/seed-task.ts";
import { taskPorts, withTasks } from "../../support/tasks.ts";

const repo = resolve(".");
const FIXTURE = join(repo, "test", "fixtures", "plugins", "audio");
const tmp = mkdtempSync(join(tmpdir(), "evals-wiring-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const CASE =
  "---\nsuite: regression\ntrials: 1\nworkspace: fixture:small-ts\nchecks:\n  - { dim: success, state: completed }\n---\nDo it.\n";

/** The audio fixture plugin with one case for its `mixer` agent. */
function pluginRoot(): PluginRoot {
  const repoDir = join(tmp, "audio");
  cpSync(FIXTURE, repoDir, { recursive: true });
  put(
    join(
      repoDir,
      ".agentbus",
      "agents",
      "mixer",
      "evals",
      "regression",
      "fade.md",
    ),
    CASE,
  );
  return {
    definitionsDir: join(repoDir, ".agentbus"),
    repoDir,
    serverRoot: repo,
  };
}

const agentsDir = AGENTS;

describe("case sources", () => {
  const project = fsProject(agentsDir, [pluginRoot()]);

  it("name core's folders, then each loaded plugin with its id", () => {
    const sources = caseSources(project.root, project.plugins.all().plugins);
    expect(sources[0]).toEqual({ definitionsDir: DEFINITIONS });
    expect(sources.slice(1).map((s) => s.plugin)).toEqual(["audio"]);
  });

  it("find the plugin agent's case as <plugin>.<name>, and core's as they are", () => {
    const { cases, errors } = loadCases(
      caseSources(project.root, project.plugins.all().plugins),
    );
    expect(errors).toEqual([]);
    const targets = new Set(cases.map((c) => c.target));
    expect(targets.has("audio.mixer")).toBe(true);
    expect(targets.has("builder")).toBe(true);
  });
});

describe("loadAllCases", () => {
  it("adds the held-out cases of <serverRoot>/data/evals-holdout/ to the repo's", () => {
    const root = join(tmp, "holdout-root");
    put(join(root, "agents", "scout", "evals", "regression", "r.md"), CASE);
    put(join(root, "data", "evals-holdout", "scout", "h.md"), CASE);
    const { cases, errors } = loadAllCases(
      corePluginRoot(join(root, "agents")),
      [],
    );
    expect(errors).toEqual([]);
    expect(cases.map((c) => [c.target, c.id, c.heldout])).toEqual([
      ["scout", "r", false],
      ["scout", "h", true],
    ]);
  });
});

// ADR 0168 §7: the judge sample runs as many judge tasks at once as the server runs turns.
describe("judgeParallel", () => {
  it("is the server's limit, else 4", () => {
    expect(judgeParallel(undefined)).toBe(4);
    expect(judgeParallel(7)).toBe(7);
    expect(judgeParallel(2)).toBe(2);
  });

  it("ignores a limit that is not a whole number from 1 up", () => {
    expect(judgeParallel(Number.POSITIVE_INFINITY)).toBe(4);
    expect(judgeParallel(0)).toBe(4);
  });
});

/** The module over a real store and repo, with the parts a test replaces. */
function evalsParts(
  store: SqliteDatabase,
  over: Partial<Parameters<typeof evalRunsModule>[0]> = {},
) {
  const project = fsProject(agentsDir, [pluginRoot()]);
  const { agents, projectRoot, listPlugins } = projectDeps(project);
  const ports = withTasks({
    clock: systemClock,
    ids: hostPorts.ids,
    store,
    project,
    workspace: hostPorts.workspace,
    ...prolog(agentsDir),
  }).tasks;
  const { applyTaskChanges, sendMessage } = taskPorts(store);
  return evalRunsModule({
    evalRuns: store.evalRuns,
    evalTasks: store.evalTasks,
    evalLabels: store.evalLabels,
    judgedItems: store.judgedItems,
    judgeTasks: store.judgeTasks,
    judgeWeeks: store.judgeWeeks,
    labelJobs: store.labelJobs,
    findAgent: agents.find,
    listPlugins,
    findTaskChain: new FindTaskChainUseCase(store.tasks),
    createTask: ports.createTask,
    cancelTask: ports.cancelTask,
    waitForTask: ports.waitForTask,
    applyTaskChanges,
    sendMessage,
    gate: { decide: async () => ({ decision: "deny", rule: "none" }) },
    unitOfWork: new SqliteUnitOfWork(store),
    clock: systemClock,
    ids: hostPorts.ids,
    projectRoot,
    agentsDir,
    ...over,
  });
}

describe("the evals module", () => {
  it("is built from a server's ports and reads its store", () => {
    const store = new SqliteDatabase(join(tmp, "agents.db"));
    try {
      const { runs } = evalsParts(store);
      expect(runs.listEvalRuns.execute(new ListEvalRunsQuery())).toEqual([]);
      expect(runs.getEvalRun.execute(new GetEvalRunQuery("e_nope"))).toBeNull();
      expect(() =>
        runs.startEvalRun.execute(new StartEvalRunCommand("nobody", "human")),
      ).toThrow("no regression cases for nobody");
    } finally {
      store.close();
    }
  });

  it("hands the server's parallel limit to the sample", async () => {
    const store = new SqliteDatabase(join(tmp, "parallel.db"));
    let open = 0;
    let peak = 0;
    let made = 0;
    const release: (() => void)[] = [];
    const candidates = Array.from({ length: 4 }, (_, i) => ({
      id: `t${i}`,
      agent: "boss",
      team: null,
      createdAt: new Date().toISOString(),
      requestedBy: "human",
      result: `result ${i}`,
      rated: true,
    }));
    const judgedItems: JudgedItemReader = {
      items: () => [],
      candidates: () => candidates,
      cachedVerdict: () => null,
      realRows: () => [],
    };
    try {
      const { judging } = evalsParts(store, {
        parallel: 2,
        judgedItems,
        // Every task is done; the `lead` profile has two rubrics.
        findTaskChain: {
          execute: ({ id }) => [
            aTask({ id, state: "completed", result: "done" }),
          ],
        },
        findAgent: {
          execute: ({ id }) =>
            ({ id, evalProfile: "lead" }) as unknown as ReturnType<
              Parameters<typeof evalRunsModule>[0]["findAgent"]["execute"]
            >,
        },
        createTask: { execute: async () => aTask({ id: `j_${made++}` }) },
        waitForTask: {
          execute: async ({ id }) => {
            open++;
            peak = Math.max(peak, open);
            await new Promise<void>((resolve) => release.push(resolve));
            open--;
            return aTask({
              id,
              state: "completed",
              result: '{"reasoning":"ok","verdict":"pass"}',
            });
          },
        },
      });
      const run = judging.judgeSample.execute(new JudgeSampleCommand());
      for (let guard = 0; guard < 200; guard++) {
        await new Promise((r) => setTimeout(r, 0));
        const next = release.splice(0);
        if (next.length === 0 && open === 0) break;
        for (const r of next) r();
      }
      expect(await run).toMatchObject({ judged: 8 });
      expect(peak).toBe(2);
    } finally {
      store.close();
    }
  });

  // ADR 0227: weekly judging over the server's real task service and gate.
  it("makes one weekly judge task through the gate and writes its verdict", async () => {
    const store = new SqliteDatabase(join(tmp, "judging.db"));
    // A week from now, so the task below is of the last full week.
    const clock = {
      ...systemClock,
      now: () => Date.now() + 7 * 86_400_000,
    };
    const { week } = lastFullWeek(clock.now());
    try {
      seedTask(store.tasks, {
        id: "t_done",
        agent: "builder",
        requestedBy: "human",
        input: "do it",
      });
      moveTask(store.tasks, "t_done", "working");
      moveTask(store.tasks, "t_done", "completed", { result: "done" });
      store.labelJobs.setSettings({ enabled: true });
      const { judging } = evalsParts(store, { clock });
      const judgeTasks = () =>
        store.tasks.list({ requestedBy: WEEKLY_REQUESTER });
      const tick = judging.judgeWeek.execute(new JudgeWeekCommand());
      await expect.poll(() => judgeTasks().length).toBe(1);
      const [made] = judgeTasks();
      if (!made) throw new Error("no judge task");
      expect(made.agent).toBe("eval-judge");
      moveTask(store.tasks, made.id, "working");
      moveTask(store.tasks, made.id, "completed", {
        result: '{"reasoning":"fine","verdict":"pass"}',
      });
      await tick;
      expect(store.judgedItems.realRows().map((r) => r.verdict)).toEqual([
        "pass",
      ]);
      expect(
        judging.getJudgingStatus.execute(new GetJudgingStatusQuery()),
      ).toMatchObject({ week, done: 1, finished: false });
    } finally {
      store.close();
    }
  });
});
